//! Live video encodes shared between requests.
//!
//! Encoding is the expensive part of a live conversion, so each FFmpeg run is
//! kept as a list of MP4 fragments on disk. Seeking back, replaying, or a
//! second viewer reads those fragments instead of encoding the picture again.
//! A run covers one version of a file (track, quality) from one start time, and
//! has a keyframe every two seconds where a reader can join.

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use tokio::io::{AsyncReadExt, BufReader};
use tokio::process::{ChildStdout, Command};
use tokio::sync::{OwnedSemaphorePermit, watch};

use crate::encoder::{self, Encoder};
use crate::{logger, paths, quality, trash};

/// Seconds between keyframes, and so between places a reader can join.
pub const GRID: f64 = 2.0;
/// Encode this far past the furthest viewer, then let FFmpeg wait.
const AHEAD: f64 = 60.0;
/// The same when fragments cannot be written to disk and stay in memory.
const AHEAD_MEMORY: f64 = 10.0;
/// Encoded before the first viewer arrives.
const HEAD_START: f64 = 4.0;
/// A viewer this close to what is encoded waits for it instead of restarting.
const NEAR: f64 = 4.0;
/// How long a paused FFmpeg outlives its last viewer.
const LINGER: Duration = Duration::from_secs(30);
/// FFmpeg that says nothing for this long is stuck and must free its slot.
const STALLED: Duration = Duration::from_secs(60);
const PART_BYTES: u64 = 16 * 1024 * 1024;
const MAX_BOX: u64 = 256 * 1024 * 1024;

/// Everything that makes two encodes interchangeable.
#[derive(Clone, Debug, PartialEq)]
pub struct Key {
    pub file: i64,
    pub path: PathBuf,
    pub size: u64,
    pub modified: Option<std::time::SystemTime>,
    pub audio: i64,
    pub height: Option<i64>,
    pub encoder: Encoder,
}

/// Builds the FFmpeg command that writes fragmented MP4 from a source second.
pub type Build = Box<dyn Fn(f64, Encoder) -> Command + Send + Sync>;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum End {
    /// The whole file was encoded.
    Finished,
    /// Nobody was watching; more can be encoded from the last keyframe.
    Stopped,
    Busy,
    Failed,
}

/// A piece of a run on disk, removed with its last fragment. The file stays
/// open, so clearing the folder does not take it from a viewer.
struct Part {
    path: PathBuf,
    file: std::fs::File,
}

impl Drop for Part {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

impl Part {
    #[cfg(unix)]
    fn write_at(&self, bytes: &[u8], at: u64) -> std::io::Result<()> {
        std::os::unix::fs::FileExt::write_all_at(&self.file, bytes, at)
    }

    #[cfg(unix)]
    fn read_at(&self, out: &mut [u8], at: u64) -> std::io::Result<()> {
        std::os::unix::fs::FileExt::read_exact_at(&self.file, out, at)
    }

    #[cfg(windows)]
    fn write_at(&self, bytes: &[u8], at: u64) -> std::io::Result<()> {
        let mut done = 0;
        while done < bytes.len() {
            use std::os::windows::fs::FileExt;
            match self.file.seek_write(&bytes[done..], at + done as u64)? {
                0 => return Err(std::io::ErrorKind::WriteZero.into()),
                n => done += n,
            }
        }
        Ok(())
    }

    #[cfg(windows)]
    fn read_at(&self, out: &mut [u8], at: u64) -> std::io::Result<()> {
        let mut done = 0;
        while done < out.len() {
            use std::os::windows::fs::FileExt;
            match self.file.seek_read(&mut out[done..], at + done as u64)? {
                0 => return Err(std::io::ErrorKind::UnexpectedEof.into()),
                n => done += n,
            }
        }
        Ok(())
    }
}

#[derive(Clone)]
enum Data {
    Disk(Arc<Part>, u64, usize),
    Memory(Bytes),
}

/// One `moof` + `mdat`, with times in seconds from the start of the run.
#[derive(Clone)]
struct Fragment {
    data: Data,
    len: u64,
    time: f64,
    end: f64,
    /// Starts with a keyframe.
    key: bool,
    clocks: Vec<Clock>,
}

impl Fragment {
    fn in_memory(&self) -> bool {
        matches!(self.data, Data::Memory(_))
    }
}

/// A track's start time inside a fragment, and where that number is stored.
#[derive(Clone, Copy)]
struct Clock {
    track: u32,
    at: usize,
    wide: bool,
    ticks: u64,
}

struct State {
    init: Option<Init>,
    first: u64,
    fragments: VecDeque<Fragment>,
    /// How far the run is encoded, in seconds.
    tail: f64,
    /// Where each viewer is, in seconds from the start of the run.
    readers: HashMap<u64, f64>,
    idle: Instant,
    /// The encoder behind the fragments; resuming must use the same one.
    encoder: Option<Encoder>,
    /// An encoder slot is held.
    encoding: bool,
    end: Option<End>,
}

impl State {
    /// The fragment a viewer joining at `time` starts with.
    fn join(&self, time: f64) -> Option<u64> {
        if time < 0.005 && self.first == 0 && !self.fragments.is_empty() {
            return Some(0);
        }
        let after = self.fragments.partition_point(|f| f.time < time - 0.005);
        let (index, found) = (self.fragments.iter().enumerate())
            .skip(after)
            .find(|(_, f)| f.key)?;
        // The first frame on or after the mark can be one frame late.
        (found.time <= time + 0.25).then_some(self.first + index as u64)
    }

    /// Whether a viewer at `time` is better served here than by a new encode.
    fn covers(&self, time: f64) -> bool {
        if time < -0.005 || matches!(self.end, Some(End::Busy | End::Failed)) {
            return false;
        }
        if self.join(time).is_some() {
            return true;
        }
        let on_grid = (time / GRID - (time / GRID).round()).abs() * GRID < 0.005;
        on_grid
            && self.end != Some(End::Finished)
            && time >= self.tail - GRID
            && time <= self.tail + NEAR
    }
}

struct Run {
    key: Key,
    /// Source time of the first frame.
    start: f64,
    build: Build,
    state: Mutex<State>,
    /// Signals new fragments to viewers and viewer moves to the encoder.
    tick: watch::Sender<()>,
}

static RUNS: Lazy<Mutex<Vec<Arc<Run>>>> = Lazy::new(Default::default);
static BYTES: AtomicU64 = AtomicU64::new(0);
static LIMIT: AtomicU64 = AtomicU64::new(0);
/// Requests waiting for an encoder slot.
static WAITING: AtomicUsize = AtomicUsize::new(0);

/// Forget fragments a previous server process left behind.
pub fn clear() {
    let _ = std::fs::remove_dir_all(paths::live_dir());
}

/// Disk allowed for kept fragments: 2 GB or a tenth of the free space.
fn measure_limit() -> u64 {
    let configured = std::env::var("FLUX_LIVE_CACHE_MB")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(2048)
        * 1024
        * 1024;
    let allowed = match trash::free_bytes(&paths::data_dir()) {
        Some(free) => free.saturating_add(BYTES.load(Ordering::Relaxed)) / 10,
        // Unknown on Windows, so take little.
        None => 512 * 1024 * 1024,
    };
    let limit = configured.min(allowed);
    LIMIT.store(limit, Ordering::Relaxed);
    limit
}

/// Begin encoding before the viewer asks, when a slot is free and nothing was
/// encoded for `key` yet.
pub fn warm(key: Key, start: f64, build: Build) {
    let (known, unwatched) = {
        let runs = RUNS.lock();
        let unwatched = runs.iter().any(|run| {
            let state = run.state.lock();
            state.end.is_none() && state.readers.is_empty()
        });
        (runs.iter().any(|run| run.key == key), unwatched)
    };
    if !known && (unwatched || quality::active() < quality::max_live()) {
        drop(open(key, start, build));
    }
}

/// Read a live encode of `key` from source second `start`.
pub fn open(key: Key, start: f64, build: Build) -> Reader {
    let mut runs = RUNS.lock();
    let found = runs
        .iter()
        .find(|run| run.key == key && run.state.lock().covers(start - run.start))
        .cloned();
    if let Some(run) = found {
        return Reader::new(run, start);
    }
    let run = Arc::new(Run {
        key,
        start,
        build,
        state: Mutex::new(State {
            init: None,
            first: 0,
            fragments: VecDeque::new(),
            tail: 0.0,
            readers: HashMap::new(),
            idle: Instant::now(),
            encoder: None,
            encoding: false,
            end: None,
        }),
        tick: watch::channel(()).0,
    });
    runs.push(run.clone());
    let reader = Reader::new(run.clone(), start);
    tokio::spawn(run.encode());
    reader
}

/// Drop kept fragments, least recently watched first, until they fit.
fn evict() {
    let limit = LIMIT.load(Ordering::Relaxed);
    if BYTES.load(Ordering::Relaxed) <= limit {
        return;
    }
    let mut runs = RUNS.lock();
    let mut idle: Vec<(Instant, Arc<Run>)> = runs
        .iter()
        .filter_map(|run| {
            let state = run.state.lock();
            (state.readers.is_empty() && state.end.is_some()).then(|| (state.idle, run.clone()))
        })
        .collect();
    idle.sort_by_key(|(since, _)| *since);
    for (_, run) in idle {
        if BYTES.load(Ordering::Relaxed) <= limit {
            return;
        }
        run.state.lock().drop_before(f64::INFINITY);
        runs.retain(|other| !Arc::ptr_eq(other, &run));
    }
    for run in runs.iter() {
        let mut state = run.state.lock();
        let Some(furthest) = state.readers.values().copied().reduce(f64::max) else {
            continue;
        };
        // What a viewer has not read yet stays. Only at twice the limit does
        // one paused far behind another have to start again.
        let mut keep = state.readers.values().copied().fold(furthest, f64::min);
        if BYTES.load(Ordering::Relaxed) > limit * 2 {
            keep = keep.max(furthest - AHEAD * 2.0);
        }
        while BYTES.load(Ordering::Relaxed) > limit && state.drop_first_before(keep) {}
    }
}

impl State {
    fn drop_first_before(&mut self, time: f64) -> bool {
        if self.fragments.front().is_none_or(|f| f.end > time) {
            return false;
        }
        if let Some(fragment) = self.fragments.pop_front() {
            BYTES.fetch_sub(fragment.len, Ordering::Relaxed);
            self.first += 1;
        }
        true
    }

    fn drop_before(&mut self, time: f64) {
        while self.drop_first_before(time) {}
    }

    /// Whether the fragment after the kept ones is the first past a two-second
    /// mark. Scene changes add keyframes in between, where nothing can resume.
    fn starts_group(&self, fragment: &Fragment) -> bool {
        let mark = ((fragment.time + 0.005) / GRID).floor() * GRID;
        let first = self.fragments.back().is_none_or(|f| f.time < mark - 0.005);
        fragment.key && first && fragment.time <= mark + 0.25
    }

    /// Stop encoding if nobody is watching and the slot is wanted or has been
    /// idle for long. Keeps whole two-second groups so encoding can resume.
    fn try_stop(&mut self) -> bool {
        let wanted = WAITING.load(Ordering::Relaxed) > 0;
        if !self.readers.is_empty() || !(wanted || self.idle.elapsed() > LINGER) {
            return false;
        }
        if self.fragments.back().is_some_and(Fragment::in_memory) {
            self.drop_before(f64::INFINITY);
        }
        while let Some(fragment) = self.fragments.pop_back() {
            BYTES.fetch_sub(fragment.len, Ordering::Relaxed);
            self.tail = fragment.time;
            if self.starts_group(&fragment) {
                break;
            }
        }
        self.end = Some(End::Stopped);
        true
    }
}

impl Drop for Run {
    fn drop(&mut self) {
        self.state.get_mut().drop_before(f64::INFINITY);
    }
}

/// A slot for one encode, taking it from a run nobody watches if need be.
async fn slot() -> Option<OwnedSemaphorePermit> {
    struct Waiting;
    impl Drop for Waiting {
        fn drop(&mut self) {
            WAITING.fetch_sub(1, Ordering::Relaxed);
        }
    }
    if let Some(slot) = quality::try_acquire() {
        return Some(slot);
    }
    WAITING.fetch_add(1, Ordering::Relaxed);
    let _waiting = Waiting;
    for run in RUNS.lock().iter() {
        run.tick.send_replace(());
    }
    quality::acquire().await
}

impl Run {
    async fn encode(self: Arc<Self>) {
        let end = match slot().await {
            Some(slot) => {
                self.state.lock().encoding = true;
                self.tick.send_replace(());
                self.run_ffmpeg(slot).await
            }
            None => End::Busy,
        };
        // `try_stop` already recorded a stop, and a viewer may have resumed it.
        if end != End::Stopped {
            self.state.lock().end = Some(end);
        }
        self.tick.send_replace(());
        let mut runs = RUNS.lock();
        let state = self.state.lock();
        // Look again under the lock: a viewer may have picked the run up.
        let useless = match state.end {
            None => false,
            Some(End::Busy | End::Failed) => true,
            Some(End::Stopped) => state.fragments.is_empty() && state.readers.is_empty(),
            Some(End::Finished) => state.fragments.back().is_none_or(Fragment::in_memory),
        };
        if useless {
            runs.retain(|run| !Arc::ptr_eq(run, &self));
        }
    }

    async fn run_ffmpeg(&self, _slot: OwnedSemaphorePermit) -> End {
        // Encoding resumes on the two-second grid the earlier fragments end on.
        let offset = (self.state.lock().tail / GRID).round() * GRID;
        let used = self.state.lock().encoder;
        let preferred = used.unwrap_or(self.key.encoder);
        let attempts = if preferred.hardware.is_some() && used.is_none() {
            2
        } else {
            1
        };
        for encoder in [preferred, preferred.software()].into_iter().take(attempts) {
            let Ok(mut child) = (self.build)(self.start + offset, encoder).spawn() else {
                return End::Failed;
            };
            let mut output =
                BufReader::with_capacity(256 * 1024, child.stdout.take().expect("piped output"));
            // Startup failures fall back to software before viewers get data.
            let first = tokio::time::timeout(Duration::from_secs(15), async {
                let init = read_init(&mut output).await?;
                let fragment = read_fragment(&mut output).await?;
                Ok::<_, std::io::Error>((init, fragment))
            });
            let first = tokio::select! {
                first = first => first,
                _ = self.unwanted() => return End::Stopped,
            };
            if let Ok(Ok((init, Some(fragment)))) = first {
                self.state.lock().encoder = Some(encoder);
                let complete = self.follow(&mut output, init, fragment, offset).await;
                return match complete {
                    Ok(Some(end)) => end,
                    Ok(None) if child.wait().await.is_ok_and(|s| s.success()) => End::Finished,
                    _ => End::Failed,
                };
            }
            if encoder.hardware.is_some() {
                encoder::hardware_failed(preferred);
            }
        }
        End::Failed
    }

    /// Ends once [`State::try_stop`] stopped the run.
    async fn unwanted(&self) {
        let mut tick = self.tick.subscribe();
        while !self.state.lock().try_stop() {
            let _ = tokio::time::timeout(Duration::from_secs(1), tick.changed()).await;
        }
    }

    /// Keep fragments until FFmpeg ends (`None`) or the run stops early.
    async fn follow(
        &self,
        output: &mut BufReader<ChildStdout>,
        init: Init,
        first: (Bytes, Bytes),
        offset: f64,
    ) -> std::io::Result<Option<End>> {
        let invalid = || std::io::Error::other("unexpected FFmpeg output");
        {
            let mut state = self.state.lock();
            // A resumed encode continues the same stream, so it must match.
            if state.init.as_ref().is_some_and(|i| i.bytes != init.bytes) {
                return Err(invalid());
            }
            state.init = Some(init.clone());
        }
        let mut writer = PartWriter::default();
        let mut tick = self.tick.subscribe();
        let mut next = Some(first);
        while let Some((moof, mdat)) = next {
            let mut fragment = init.fragment(&moof, offset).ok_or_else(invalid)?;
            let bytes: Bytes = [moof, mdat].concat().into();
            fragment.len = bytes.len() as u64;
            fragment.data = writer.write(bytes).await;
            let in_memory = fragment.in_memory();
            BYTES.fetch_add(fragment.len, Ordering::Relaxed);
            {
                let mut state = self.state.lock();
                state.tail = fragment.end;
                state.fragments.push_back(fragment);
                if in_memory {
                    // Memory holds only what viewers still have to read.
                    let furthest = state.readers.values().copied().fold(0.0, f64::max);
                    let slowest = state.readers.values().copied().fold(furthest, f64::min);
                    state.drop_before(slowest.max(furthest - AHEAD_MEMORY * 2.0));
                }
            }
            self.tick.send_replace(());
            evict();

            // Wait while far enough ahead, or while nobody is watching.
            loop {
                {
                    let mut state = self.state.lock();
                    if state.try_stop() {
                        return Ok(Some(End::Stopped));
                    }
                    let ahead = if in_memory { AHEAD_MEMORY } else { AHEAD };
                    let furthest = state.readers.values().copied().reduce(f64::max);
                    let more = match furthest {
                        Some(at) => state.tail - at < ahead,
                        None => state.first == 0 && state.tail < HEAD_START,
                    };
                    if more {
                        break;
                    }
                }
                let _ = tokio::time::timeout(Duration::from_secs(5), tick.changed()).await;
            }

            next = tokio::select! {
                fragment = tokio::time::timeout(STALLED, read_fragment(output)) => {
                    fragment.map_err(|_| std::io::ErrorKind::TimedOut)??
                }
                _ = self.unwanted() => return Ok(Some(End::Stopped)),
            };
        }
        Ok(None)
    }
}

/// Writes fragments into part files, or keeps them in memory when it cannot.
#[derive(Default)]
struct PartWriter {
    open: Option<(Arc<Part>, u64)>,
}

impl PartWriter {
    async fn write(&mut self, bytes: Bytes) -> Data {
        let open = self.open.take().filter(|(_, size)| *size < PART_BYTES);
        let data = bytes.clone();
        let written = tokio::task::spawn_blocking(move || {
            let (part, at) = match open {
                Some(open) => open,
                None => {
                    if measure_limit() < PART_BYTES {
                        return None;
                    }
                    let dir = paths::live_dir();
                    std::fs::create_dir_all(&dir).ok()?;
                    let path = dir.join(format!("{}.part", uuid::Uuid::new_v4().simple()));
                    let file = std::fs::OpenOptions::new()
                        .read(true)
                        .write(true)
                        .create_new(true)
                        .open(&path)
                        .ok()?;
                    (Arc::new(Part { path, file }), 0)
                }
            };
            part.write_at(&data, at).ok()?;
            Some((part, at + data.len() as u64))
        })
        .await
        .ok()
        .flatten();
        let Some((part, size)) = written else {
            return Data::Memory(bytes);
        };
        let at = size - bytes.len() as u64;
        self.open = Some((part.clone(), size));
        Data::Disk(part, at, bytes.len())
    }
}

/// One viewer of a run.
pub struct Reader {
    run: Arc<Run>,
    id: u64,
    /// Seconds from the start of the run.
    at: f64,
    next: Option<u64>,
    /// Seconds taken off every timestamp so the viewer's stream starts at zero.
    shift: f64,
    tick: watch::Receiver<()>,
}

impl Drop for Reader {
    fn drop(&mut self) {
        let mut state = self.run.state.lock();
        state.readers.remove(&self.id);
        if state.readers.is_empty() {
            state.idle = Instant::now();
        }
        drop(state);
        self.run.tick.send_replace(());
    }
}

impl Reader {
    fn new(run: Arc<Run>, start: f64) -> Self {
        static IDS: AtomicU64 = AtomicU64::new(0);
        let id = IDS.fetch_add(1, Ordering::Relaxed);
        let at = (start - run.start).max(0.0);
        run.state.lock().readers.insert(id, at);
        let tick = run.tick.subscribe();
        run.tick.send_replace(());
        Reader {
            run,
            id,
            at,
            next: None,
            shift: 0.0,
            tick,
        }
    }

    /// The next bytes of the stream: the header and first fragment, then one
    /// fragment at a time. `None` once the whole file was sent.
    pub async fn next(&mut self) -> Result<Option<Bytes>, End> {
        loop {
            self.tick.borrow_and_update();
            if let Some(found) = self.take()? {
                let Some((header, fragment, shifts)) = found else {
                    return Ok(None);
                };
                self.run.tick.send_replace(());
                let bytes = load(header, fragment, shifts).await;
                return bytes.map(Some).ok_or(End::Failed);
            }
            if self.tick.changed().await.is_err() {
                return Err(End::Failed);
            }
        }
    }

    /// `Ok(None)`: wait for the encoder. `Ok(Some(None))`: the stream is over.
    #[allow(clippy::type_complexity)]
    fn take(&mut self) -> Result<Option<Option<(Bytes, Fragment, Vec<u64>)>>, End> {
        let mut state = self.run.state.lock();
        let joining = self.next.is_none();
        // Take a slot for the rest before promising the part already encoded.
        if joining && state.end == Some(End::Stopped) {
            state.end = None;
            state.encoding = false;
            tokio::spawn(self.run.clone().encode());
        }
        if joining && state.end.is_none() && !state.encoding {
            return Ok(None);
        }
        if joining && let Some(end @ (End::Busy | End::Failed)) = state.end {
            return Err(end);
        }
        if joining {
            self.next = state.join(self.at);
            if self.next.is_none() && state.tail > self.at + GRID {
                return Err(End::Failed);
            }
        }
        let index = self.next.map(|next| next.checked_sub(state.first));
        let fragment = match index {
            Some(None) => return Err(End::Failed),
            Some(Some(index)) => state.fragments.get(index as usize).cloned(),
            None => None,
        };
        let Some(fragment) = fragment else {
            return match state.end {
                None | Some(End::Stopped) => Ok(None),
                Some(End::Finished) if !joining => Ok(Some(None)),
                Some(End::Finished) => Err(End::Failed),
                Some(end) => Err(end),
            };
        };
        let init = state.init.as_ref().ok_or(End::Failed)?;
        let mut header = Bytes::new();
        if joining {
            header = init.bytes.clone();
            // Sound can begin a moment before the picture in a fragment.
            self.shift = fragment
                .clocks
                .iter()
                .map(|c| c.ticks as f64 / init.timescale(c.track))
                .fold(self.at, f64::min);
        }
        let shifts = fragment
            .clocks
            .iter()
            .map(|c| (self.shift * init.timescale(c.track)).round() as u64)
            .collect();
        self.next = self.next.map(|next| next + 1);
        self.at = fragment.time;
        state.readers.insert(self.id, self.at);
        Ok(Some(Some((header, fragment, shifts))))
    }
}

async fn load(header: Bytes, fragment: Fragment, shifts: Vec<u64>) -> Option<Bytes> {
    let read = move || {
        let mut out = Vec::with_capacity(header.len() + fragment.len as usize);
        out.extend_from_slice(&header);
        match &fragment.data {
            Data::Memory(bytes) => out.extend_from_slice(bytes),
            Data::Disk(part, at, len) => {
                out.resize(header.len() + len, 0);
                part.read_at(&mut out[header.len()..], *at).ok()?;
            }
        }
        for (clock, shift) in fragment.clocks.iter().zip(shifts) {
            clock.set(&mut out[header.len()..], clock.ticks.saturating_sub(shift));
        }
        Some(Bytes::from(out))
    };
    let bytes = tokio::task::spawn_blocking(read).await.ok().flatten();
    if bytes.is_none() {
        logger::write("warn", "playback", "kept live video was unreadable", None);
    }
    bytes
}

// --- MP4 ---------------------------------------------------------------------------

/// The stream header and what is needed to read its fragments.
#[derive(Clone)]
struct Init {
    bytes: Bytes,
    /// `(track id, ticks per second, is video)`.
    tracks: Vec<(u32, u32, bool)>,
}

fn be32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

fn be64(b: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(at..at + 8)?.try_into().ok()?))
}

/// Child boxes of `b` from `at`, as `(type, content start, content end)`.
fn boxes(b: &[u8], mut at: usize, end: usize) -> Vec<([u8; 4], usize, usize)> {
    let mut found = Vec::new();
    while let Some(size) = be32(b, at).filter(|s| *s >= 8) {
        let next = at + size as usize;
        if next > end.min(b.len()) {
            break;
        }
        found.push((b[at + 4..at + 8].try_into().unwrap(), at + 8, next));
        at = next;
    }
    found
}

fn child(b: &[u8], parent: (usize, usize), name: &[u8; 4]) -> Option<(usize, usize)> {
    boxes(b, parent.0, parent.1)
        .into_iter()
        .find(|(kind, _, _)| kind == name)
        .map(|(_, start, end)| (start, end))
}

impl Init {
    fn parse(bytes: Bytes) -> Option<Self> {
        let b = &bytes[..];
        let moov = child(b, (0, b.len()), b"moov")?;
        let tracks = boxes(b, moov.0, moov.1)
            .into_iter()
            .filter(|(kind, _, _)| kind == b"trak")
            .map(|(_, start, end)| {
                let (tkhd, _) = child(b, (start, end), b"tkhd")?;
                let id = be32(b, tkhd + if b[tkhd] == 1 { 20 } else { 12 })?;
                let mdia = child(b, (start, end), b"mdia")?;
                let (mdhd, _) = child(b, mdia, b"mdhd")?;
                let scale = be32(b, mdhd + if b[mdhd] == 1 { 20 } else { 12 })?;
                let (hdlr, _) = child(b, mdia, b"hdlr")?;
                let video = b.get(hdlr + 8..hdlr + 12)? == b"vide";
                (scale > 0).then_some((id, scale, video))
            })
            .collect::<Option<Vec<_>>>()?;
        Some(Init { bytes, tracks })
    }

    fn timescale(&self, track: u32) -> f64 {
        self.tracks
            .iter()
            .find(|(id, _, _)| *id == track)
            .map_or(1.0, |(_, scale, _)| *scale as f64)
    }

    /// Read a `moof` whose encode began `offset` seconds into the run.
    fn fragment(&self, moof: &[u8], offset: f64) -> Option<Fragment> {
        let root = child(moof, (0, moof.len()), b"moof")?;
        let (mut clocks, mut picture, mut sound) = (Vec::new(), None, None);
        for (_, start, end) in boxes(moof, root.0, root.1)
            .into_iter()
            .filter(|(kind, _, _)| kind == b"traf")
        {
            let (tfhd, _) = child(moof, (start, end), b"tfhd")?;
            let flags = be32(moof, tfhd)? & 0xff_ffff;
            let track = be32(moof, tfhd + 4)?;
            let mut at = tfhd + 8;
            let mut field = |flag: u32, size: usize| {
                let here = at;
                (flags & flag != 0).then(|| {
                    at += size;
                    here
                })
            };
            field(0x1, 8);
            field(0x2, 4);
            let duration = field(0x8, 4).and_then(|at| be32(moof, at)).unwrap_or(0);
            field(0x10, 4);
            let default_flags = field(0x20, 4).and_then(|at| be32(moof, at)).unwrap_or(0);

            let (tfdt, _) = child(moof, (start, end), b"tfdt")?;
            let wide = *moof.get(tfdt)? == 1;
            let stored = if wide {
                be64(moof, tfdt + 4)?
            } else {
                be32(moof, tfdt + 4)? as u64
            };
            let scale = self.timescale(track);
            let clock = Clock {
                track,
                at: tfdt + 4,
                wide,
                ticks: stored + (offset * scale).round() as u64,
            };
            let mut ticks = 0u64;
            let mut first_flags = None;
            for (_, trun, _) in boxes(moof, start, end)
                .into_iter()
                .filter(|(kind, _, _)| kind == b"trun")
            {
                let (length, flags) = run_length(moof, trun, duration, default_flags)?;
                ticks += length;
                first_flags.get_or_insert(flags);
            }
            clocks.push(clock);
            let time = clock.ticks as f64 / scale;
            let span = (
                time,
                time + ticks as f64 / scale,
                first_flags.unwrap_or(0) & 0x1_0000 == 0,
            );
            if self
                .tracks
                .iter()
                .any(|(id, _, video)| *id == track && *video)
            {
                picture = Some(span);
            } else {
                sound = Some(span);
            }
        }
        let (time, end, key) = match (picture, sound) {
            (Some(picture), _) => picture,
            (None, Some((time, end, _))) => (time, end, false),
            (None, None) => return None,
        };
        Some(Fragment {
            data: Data::Memory(Bytes::new()),
            len: 0,
            time,
            end,
            key,
            clocks,
        })
    }
}

/// Total duration and first sample's flags of a `trun`.
fn run_length(b: &[u8], trun: usize, duration: u32, default_flags: u32) -> Option<(u64, u32)> {
    let flags = be32(b, trun)? & 0xff_ffff;
    let count = be32(b, trun + 4)? as usize;
    let mut at = trun + 8;
    if flags & 0x1 != 0 {
        at += 4;
    }
    let mut first = default_flags;
    if flags & 0x4 != 0 {
        first = be32(b, at)?;
        at += 4;
    }
    let sizes = [0x100, 0x200, 0x400, 0x800].map(|f| if flags & f != 0 { 4 } else { 0 });
    if flags & 0x404 == 0x400 {
        first = be32(b, at + sizes[0] + sizes[1])?;
    }
    if flags & 0x100 == 0 {
        return Some((duration as u64 * count as u64, first));
    }
    let stride = sizes.iter().sum::<usize>();
    let mut total = 0u64;
    for sample in 0..count {
        total += be32(b, at + sample * stride)? as u64;
    }
    Some((total, first))
}

impl Clock {
    fn set(&self, fragment: &mut [u8], ticks: u64) {
        if self.wide {
            fragment[self.at..self.at + 8].copy_from_slice(&ticks.to_be_bytes());
        } else {
            fragment[self.at..self.at + 4].copy_from_slice(&(ticks as u32).to_be_bytes());
        }
    }
}

/// The next whole top-level box, or `None` at the end of the output.
async fn read_box(
    output: &mut BufReader<ChildStdout>,
) -> std::io::Result<Option<([u8; 4], Bytes)>> {
    let mut head = [0u8; 8];
    if output.read(&mut head[..1]).await? == 0 {
        return Ok(None);
    }
    output.read_exact(&mut head[1..]).await?;
    let mut bytes = head.to_vec();
    let mut size = u32::from_be_bytes(head[..4].try_into().unwrap()) as u64;
    if size == 1 {
        let mut long = [0u8; 8];
        output.read_exact(&mut long).await?;
        bytes.extend_from_slice(&long);
        size = u64::from_be_bytes(long);
    }
    let rest = size
        .checked_sub(bytes.len() as u64)
        .filter(|rest| *rest <= MAX_BOX)
        .ok_or_else(|| std::io::Error::other("bad MP4 box"))?;
    bytes.reserve_exact(rest as usize);
    if output.take(rest).read_to_end(&mut bytes).await? as u64 != rest {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    Ok(Some((head[4..].try_into().unwrap(), bytes.into())))
}

async fn read_init(output: &mut BufReader<ChildStdout>) -> std::io::Result<Init> {
    let mut bytes = Vec::new();
    while let Some((kind, data)) = read_box(output).await? {
        bytes.extend_from_slice(&data);
        if &kind == b"moov" {
            return Init::parse(bytes.into())
                .ok_or_else(|| std::io::Error::other("unreadable MP4 header"));
        }
    }
    Err(std::io::ErrorKind::UnexpectedEof.into())
}

/// The next `moof` and its `mdat`.
async fn read_fragment(
    output: &mut BufReader<ChildStdout>,
) -> std::io::Result<Option<(Bytes, Bytes)>> {
    let mut moof = None;
    while let Some((kind, data)) = read_box(output).await? {
        match (&kind, moof.take()) {
            (b"moof", _) => moof = Some(data),
            (b"mdat", Some(moof)) => return Ok(Some((moof, data))),
            _ => {}
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mp4(name: &[u8; 4], parts: &[&[u8]]) -> Vec<u8> {
        let body = parts.concat();
        [&(body.len() as u32 + 8).to_be_bytes()[..], name, &body].concat()
    }

    fn words(values: &[u32]) -> Vec<u8> {
        values.iter().flat_map(|v| v.to_be_bytes()).collect()
    }

    fn header() -> Init {
        let track = |id: u32, scale: u32, kind: &[u8; 4]| {
            let hdlr = mp4(b"hdlr", &[&words(&[0, 0]), kind]);
            let mdhd = mp4(b"mdhd", &[&words(&[0, 0, 0, scale, 0])]);
            let tkhd = mp4(b"tkhd", &[&words(&[0, 0, 0, id])]);
            mp4(b"trak", &[&tkhd, &mp4(b"mdia", &[&mdhd, &hdlr])])
        };
        let tracks = [track(1, 1000, b"vide"), track(2, 48_000, b"soun")].concat();
        Init::parse(
            [mp4(b"ftyp", &[]), mp4(b"moov", &[&tracks])]
                .concat()
                .into(),
        )
        .unwrap()
    }

    /// Half a second of picture (five frames) and sound.
    fn moof(time: f64, key: bool) -> Vec<u8> {
        let traf = |id: u32, scale: f64, duration: u32, count: u32, flags: u32| {
            let ticks = (time * scale) as u64;
            mp4(
                b"traf",
                &[
                    &mp4(b"tfhd", &[&words(&[0x2_0028, id, duration, 0x1_0000])]),
                    &mp4(b"tfdt", &[&words(&[0x100_0000]), &ticks.to_be_bytes()]),
                    &mp4(b"trun", &[&words(&[0x5, count, 0, flags])]),
                ],
            )
        };
        let picture = traf(1, 1000.0, 100, 5, if key { 0 } else { 0x1_0000 });
        mp4(b"moof", &[&picture, &traf(2, 48_000.0, 1000, 24, 0)])
    }

    fn state(fragments: usize) -> State {
        let init = header();
        let fragments: VecDeque<Fragment> = (0..fragments)
            .map(|i| {
                let time = i as f64 * 0.5;
                let mut fragment = init.fragment(&moof(time, i % 4 == 0), 0.0).unwrap();
                let file = tempfile::tempfile().unwrap();
                let path = PathBuf::from("no-such.part");
                fragment.data = Data::Disk(Arc::new(Part { path, file }), 0, 0);
                fragment
            })
            .collect();
        State {
            tail: fragments.back().map_or(0.0, |f| f.end),
            init: Some(init),
            first: 0,
            fragments,
            readers: HashMap::new(),
            idle: Instant::now(),
            encoder: None,
            encoding: true,
            end: None,
        }
    }

    #[test]
    fn reads_and_moves_fragment_times() {
        let init = header();
        let bytes = moof(3.0, true);
        let fragment = init.fragment(&bytes, 10.0).unwrap();
        assert_eq!(
            (fragment.time, fragment.end, fragment.key),
            (13.0, 13.5, true)
        );
        assert!(!init.fragment(&moof(3.5, false), 0.0).unwrap().key);

        let mut moved = bytes.clone();
        for clock in &fragment.clocks {
            clock.set(
                &mut moved,
                clock.ticks - (13.0 * init.timescale(clock.track)) as u64,
            );
        }
        assert_eq!(moved, moof(0.0, true));
    }

    #[test]
    fn viewers_join_at_keyframes_already_encoded() {
        let mut state = state(13);
        assert_eq!(state.join(0.0), Some(0));
        assert_eq!(state.join(4.0), Some(8));
        // An exact position between keyframes needs its own encode.
        assert!(state.join(3.0).is_none() && !state.covers(3.0));
        // 6.5 s are encoded: wait for 8 s, start again for 20 s.
        assert!(state.covers(8.0) && !state.covers(20.0) && !state.covers(-2.0));
        state.end = Some(End::Finished);
        assert!(state.covers(4.0) && !state.covers(8.0));
        state.end = Some(End::Failed);
        assert!(!state.covers(4.0));
    }

    #[test]
    fn stopping_keeps_whole_groups_and_dropping_keeps_positions() {
        let mut state = state(13);
        state.readers.insert(1, 0.0);
        state.idle = Instant::now() - LINGER * 2;
        assert!(!state.try_stop());
        state.readers.clear();
        assert!(state.try_stop());
        assert_eq!((state.tail, state.fragments.len()), (6.0, 12));
        // A scene change at 5.5 s is no place to resume from; 4 s is.
        state.end = None;
        state.fragments[11].key = true;
        assert!(state.try_stop());
        assert_eq!(state.tail, 4.0);
        state.drop_before(2.0);
        assert_eq!((state.first, state.join(2.0)), (4, Some(4)));
        assert!(!state.covers(0.0));
    }
}
