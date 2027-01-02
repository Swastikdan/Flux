/// Dev-only fixtures for the `break-ui` stress-test workflow.
///
/// Every value comes from `CATALOG.md` (realistic production extremes, never
/// nonsense strings) or the repo's actual API/schema limits.
import type {
  AuthDeviceInfo,
  CollectionDetail,
  CollectionSummary,
  CrashesResponse,
  HomePayload,
  ItemCard,
  LibraryItem,
  OptimizerStatus,
  PersonDetail,
  PersonSummary,
  PlaybackSessionInfo,
  ReviewEntry,
  ReviewPayload,
  SearchResponse,
  ServerSettings,
  ServerStatus,
  TitleDetail,
  TmdbMatchSearchResponse,
  TrickplayStatus,
} from "@flux/api-client";
import type { AccountUser, AuthDevice, PairingCode } from "@/auth";

export type BreakUiDataset = "off" | "demo" | "worst" | "empty" | "one" | "huge";

// ---------------------------------------------------------------------------
// Inline SVG media helpers (no external network dependencies)
// ---------------------------------------------------------------------------

function svgUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

function makePoster(label: string, accent: string, bg = "#18181b"): string {
  const safe = label.replace(/[<>&"]/g, "");
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="400" height="600">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="${bg}"/>
        </linearGradient>
      </defs>
      <rect width="400" height="600" fill="url(#g)"/>
      <text x="28" y="530" fill="#fff" font-family="system-ui,sans-serif" font-size="30" font-weight="700">${safe.slice(0, 18)}</text>
    </svg>`,
  );
}

function makeBackdrop(label: string, accent: string, bg = "#09090b"): string {
  const safe = label.replace(/[<>&"]/g, "");
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.5"/>
          <stop offset="100%" stop-color="${bg}"/>
        </linearGradient>
      </defs>
      <rect width="1280" height="720" fill="url(#g)"/>
      <text x="64" y="650" fill="rgba(255,255,255,0.22)" font-family="system-ui,sans-serif" font-size="48" font-weight="800">${safe.slice(0, 28)}</text>
    </svg>`,
  );
}

function makeAvatar(text: string, bg: string): string {
  const safe = text.replace(/[<>&"]/g, "");
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
      <rect width="256" height="256" fill="${bg}"/>
      <text x="128" y="152" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif" font-size="96" font-weight="700">${safe}</text>
    </svg>`,
  );
}

// Extreme aspect ratios and dark-on-dark logo from CATALOG.md
const PANORAMA_IMAGE = svgUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4000 200" width="4000" height="200">
    <rect width="4000" height="200" fill="#1e3a8a"/>
    <circle cx="200" cy="100" r="80" fill="#f59e0b"/>
    <circle cx="2000" cy="100" r="80" fill="#10b981"/>
    <circle cx="3800" cy="100" r="80" fill="#ef4444"/>
  </svg>`,
);

const TALL_IMAGE = svgUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 4000" width="200" height="4000">
    <rect width="200" height="4000" fill="#7c2d12"/>
    <circle cx="100" cy="200" r="70" fill="#fde047"/>
    <circle cx="100" cy="2000" r="70" fill="#38bdf8"/>
    <circle cx="100" cy="3800" r="70" fill="#a78bfa"/>
  </svg>`,
);

const DARK_LOGO_TRANSPARENT = svgUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 120" width="500" height="120">
    <text x="0" y="88" fill="#111113" font-family="system-ui,sans-serif" font-size="76" font-weight="900">NIGHTFALL</text>
  </svg>`,
);

const BROKEN_IMAGE_URL = "/api/images/missing-404";

// ---------------------------------------------------------------------------
// Realistic worst-case strings (CATALOG.md)
// ---------------------------------------------------------------------------

const LONG_TITLE =
  "The Extraordinary Chronicle of Bartholomew Fitzgerald & the Northwind Industries Holdings Syndicate — Part XII (Director's Extended Cut) [4K HDR Remastered]";
const UNBREAKABLE_TITLE =
  "Benachrichtigungseinstellungen_ParamètresDeConfidentialité_Q3BoardDeck_FINAL_v12_approved.mkv";
const DIACRITICS_TITLE = "Đặng Thị Ngọc Hân: Hành Trình Về Phương Nam — Mùa Thu Hà Nội";
const CJK_TITLE = "千と千尋の神隠し・特別完全版ディレクターズカット";
const RTL_TITLE = "نور الهدى عبد الرحمن — رحلة عبر الصحراء الكبرى";
const ESCAPING_TITLE = `<script>alert(1)</script> &amp; **bold** "Quotes" 'Apostrophe'`;
const NEWLINE_TITLE = "Line one title\nLine two after newline";
const LONG_OVERVIEW =
  "An ambitious archivist uncovers a forgotten 1974 shipping manifest linking three coastal observatories, a vanished cartographer, and a decades-long dispute over maritime salvage rights. ".repeat(
    11,
  );
const LONG_GENRES = [
  "Science Fiction & Speculative Fantasy",
  "Historical Biographical Documentary",
  "Action-Adventure",
  "Mystery",
  "Thriller",
  "Psychological Drama",
  "Noir",
  "International Cinema",
  "Family",
  "Musical",
  "Western",
  "Animation",
];

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

export interface BreakUiState {
  status: ServerStatus;
  me: { user: AccountUser; device: AuthDevice };
  users: AccountUser[];
  rulesByUser: Record<number, Array<{ scope: "library" | "folder" | "item"; target: string; allowed: boolean }>>;
  myDevices: AuthDevice[];
  allDevices: AuthDeviceInfo[];
  certificate: { fingerprint: string | null };
  pairingCode: PairingCode;
  libraries: LibraryItem[];
  home: HomePayload;
  items: ItemCard[];
  history: ItemCard[];
  collections: CollectionSummary[];
  collectionDetails: Record<number, CollectionDetail>;
  titles: Record<string, TitleDetail>;
  people: Record<number, PersonDetail>;
  searchPeople: PersonSummary[];
  review: ReviewEntry[];
  sessions: PlaybackSessionInfo[];
  trickplay: TrickplayStatus;
  optimizer: OptimizerStatus;
  settings: ServerSettings;
  logs: string[];
  crashes: CrashesResponse["crashes"];
  matchSearch: TmdbMatchSearchResponse;
}

const NOW_ISO = new Date().toISOString();
const FUTURE_ISO = new Date(Date.now() + 3 * 86_400_000).toISOString();
const MINUTES_AGO = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const DAYS_AGO = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

function baseSettings(): ServerSettings {
  return {
    localOnly: false,
    directPlayOnly: false,
    port: 8765,
    bindAddress: "0.0.0.0",
    logLevel: "info",
    metadataLanguage: "en-US",
    preferredAudioLanguage: "en",
    metadataRegion: "US",
    autoOptimize: false,
    skipSegmentsEnabled: true,
    prepareBeforePlaying: false,
    hardwareAcceleration: true,
    transcodeProfile: "balanced",
    optimizeMaxCacheGb: 20,
    optimizeStorage: "data",
    replaceOriginal: false,
    moveOriginalsToTrash: true,
    probeConcurrency: 4,
    hasTmdbToken: true,
    tokenSource: "config",
    note: "",
    version: "0.0.67",
    prefetchMaxConcurrent: 4,
    prefetchMaxCacheMb: 150,
    httpsPort: 8766,
    trustedProxies: [],
    publicUrl: "https://flux.home.example.com",
    tlsCertPath: "",
    tlsKeyPath: "",
  };
}

function makeItem(
  id: number,
  overrides: Partial<ItemCard> = {},
): ItemCard {
  const kind = overrides.kind ?? "movie";
  const name = overrides.name ?? `Arrival ${id}`;
  return {
    id,
    publicId: overrides.publicId ?? `item-${id}`,
    kind,
    name,
    year: 2024,
    poster: makePoster(name, "#2563eb"),
    backdrop: makeBackdrop(name, "#1d4ed8"),
    overview: "A linguist works with the military to communicate with alien lifeforms.",
    rating: 8.2,
    runtime: 116,
    genres: ["Sci-Fi", "Drama"],
    tmdbId: 329865 + id,
    matchStatus: "matched",
    fileId: 1000 + id,
    libraryFolder: "/Volumes/Media/Movies",
    watch: null,
    watchedAt: DAYS_AGO(1),
    ...overrides,
  };
}

function makeTitleDetail(item: ItemCard, overrides: Partial<TitleDetail> = {}): TitleDetail {
  return {
    item,
    logo: null,
    metadata: {
      overview: item.overview,
      tagline: "Why are they here?",
      runtime: item.runtime,
      rating: item.rating,
      certification: item.certification ?? "PG-13",
      genres: item.genres,
    },
    cast: [
      { id: 1, name: "Amy Adams", character: "Dr. Louise Banks", photo: makeAvatar("AA", "#2563eb") },
      { id: 2, name: "Jeremy Renner", character: "Ian Donnelly", photo: makeAvatar("JR", "#475569") },
    ],
    trailer: { provider: "youtube", key: "tFMo3UJ4B4g", name: "Official Trailer" },
    extras: [{ provider: "youtube", key: "abc123", name: "Behind the Scenes", type: "Featurette" }],
    seasons: null,
    episodes: null,
    file: {
      fileId: item.fileId ?? 1000 + item.id,
      itemId: item.id,
      container: "mkv",
      videoCodec: "hevc",
      videoProfile: "Main 10",
      width: 3840,
      height: 2160,
      fps: 23.976,
      hdr: "HDR10",
      size: 14.8 * 1024 ** 3,
      duration: (item.runtime ?? 116) * 60,
      subtitleCount: 4,
      analysisStatus: "done",
      analysisError: null,
      likelyPlayPath: "direct",
      likelyPlayReason: "Browser supports container and codec.",
      audio: [{ codec: "eac3", channels: 6, language: "eng", isDefault: true }],
    },
    tmdbType: item.kind === "series" ? "tv" : "movie",
    unmatched: false,
    matchReason: null,
    ...overrides,
  };
}

function makeDemoState(): BreakUiState {
  const admin: AccountUser = {
    id: 1,
    username: "Jane Doe",
    role: "admin",
    disabled: false,
    maxAge: null,
    blockUnrated: false,
    avatar: makeAvatar("JD", "#2563eb"),
  };
  const myDevice: AuthDevice = {
    id: 1,
    deviceId: "macbook-pro",
    name: "MacBook Pro",
    createdAt: DAYS_AGO(30),
    lastSeen: MINUTES_AGO(2),
    lastIp: "192.168.1.24",
    revoked: false,
  };
  const items: ItemCard[] = [
    makeItem(1, { name: "Dune: Part Two", year: 2024, rating: 8.5, runtime: 166, poster: makePoster("Dune", "#d97706"), backdrop: makeBackdrop("Dune: Part Two", "#b45309"), genres: ["Sci-Fi", "Adventure"], watchlist: true }),
    makeItem(2, { name: "Arrival", year: 2016, rating: 7.9, runtime: 116, poster: makePoster("Arrival", "#0284c7"), backdrop: makeBackdrop("Arrival", "#0369a1"), watch: { position: 3200, duration: 6960, played: false, percent: 46 } }),
    makeItem(3, { name: "Severance", kind: "series", year: 2022, rating: 8.7, runtime: 52, poster: makePoster("Severance", "#16a34a"), backdrop: makeBackdrop("Severance", "#15803d"), genres: ["Drama", "Thriller"], favorite: true }),
    makeItem(4, { name: "Past Lives", year: 2023, rating: 8.1, runtime: 106, poster: makePoster("Past Lives", "#9333ea"), backdrop: makeBackdrop("Past Lives", "#7e22ce"), genres: ["Romance", "Drama"] }),
    makeItem(5, { name: "The Holdovers", year: 2023, rating: 7.9, runtime: 133, poster: makePoster("Holdovers", "#dc2626"), backdrop: makeBackdrop("The Holdovers", "#b91c1c"), genres: ["Comedy", "Drama"], watch: { position: 7980, duration: 7980, played: true, percent: 100 } }),
    makeItem(6, { name: "Andor", kind: "series", year: 2022, rating: 8.4, runtime: 48, poster: makePoster("Andor", "#475569"), backdrop: makeBackdrop("Andor", "#334155"), genres: ["Sci-Fi", "Action"] }),
  ];

  const titles: Record<string, TitleDetail> = {};
  for (const item of items) {
    titles[item.publicId] = makeTitleDetail(
      item,
      item.kind === "series"
        ? {
            file: null,
            seasons: [
              { id: 1, number: 1, name: "Season 1", poster: item.poster },
              { id: 2, number: 2, name: "Season 2", poster: item.poster },
            ],
            episodes: [
              makeItem(item.id * 100 + 1, {
                kind: "episode",
                name: "S01E01 · Good News About Hell",
                parentId: item.id,
                parentPublicId: item.publicId,
                parentTitle: item.name,
                seasonNumber: 1,
                episodeNumber: 1,
                runtime: 57,
                watch: { position: 3420, duration: 3420, played: true, percent: 100 },
              }),
              makeItem(item.id * 100 + 2, {
                kind: "episode",
                name: "S01E02 · Half Loop",
                parentId: item.id,
                parentPublicId: item.publicId,
                parentTitle: item.name,
                seasonNumber: 1,
                episodeNumber: 2,
                runtime: 55,
                watch: { position: 1500, duration: 3300, played: false, percent: 45 },
              }),
            ],
          }
        : {},
    );
    titles[String(item.id)] = titles[item.publicId]!;
  }

  const collections: CollectionSummary[] = [
    { id: 1, name: "Weekend Sci-Fi", description: "Favorites for late Friday nights.", count: 3, poster: items[0]!.poster, source: "custom", contains: true },
    { id: -10, name: "Dune Collection", description: null, count: 2, poster: items[0]!.poster, source: "tmdb", contains: false },
  ];

  const people: Record<number, PersonDetail> = {
    1: { person: { id: 1, name: "Amy Adams", photo: makeAvatar("AA", "#2563eb") }, items: items.slice(0, 3) },
    2: { person: { id: 2, name: "Jeremy Renner", photo: makeAvatar("JR", "#475569") }, items: items.slice(1, 3) },
  };

  return {
    status: {
      version: "0.0.67",
      serverId: "flux-demo-01",
      adminAvailable: true,
      uptimeSeconds: 18420,
      bind: "0.0.0.0",
      port: 8765,
      httpsPort: 8766,
      setupComplete: true,
      ownerCreated: true,
      hasTmdbToken: true,
      hasLibraries: true,
      scan: { scanId: 1, status: "idle", libraryId: null, libraryName: null, filesSeen: 42, filesUpdated: 42, issues: 0, currentFile: null },
      recentScans: [{ id: 1, status: "done", files_seen: 42, issues: 0, started_at: DAYS_AGO(1), finished_at: DAYS_AGO(1) }],
      optimizer: { enabled: true, running: false, paused: false, queued: 0, current: null, counts: {}, cacheBytes: 2.4 * 1024 ** 3 },
    },
    me: { user: admin, device: myDevice },
    users: [
      admin,
      { id: 2, username: "Sam Lee", role: "user", disabled: false, maxAge: 13, blockUnrated: true, avatar: null },
    ],
    rulesByUser: {
      1: [{ scope: "library", target: "1", allowed: true }],
      2: [{ scope: "library", target: "1", allowed: true }],
    },
    myDevices: [
      myDevice,
      { id: 2, deviceId: "iphone-15", name: "Jane’s iPhone", createdAt: DAYS_AGO(14), lastSeen: DAYS_AGO(1), lastIp: "192.168.1.48", revoked: false },
    ],
    allDevices: [
      { ...myDevice, userId: 1, username: "Jane Doe", lastIp: "192.168.1.24", revoked: false },
      { id: 2, userId: 2, deviceId: "iphone-15", name: "Sam’s iPhone", createdAt: DAYS_AGO(14), lastSeen: DAYS_AGO(1), lastIp: "192.168.1.48", revoked: false, username: "Sam Lee" },
    ],
    certificate: { fingerprint: "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99" },
    pairingCode: { code: "482-917", expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() },
    libraries: [
      { id: 1, name: "Movies", type: "movies", language: "en", paths: ["/Volumes/Media/Movies"], counts: { items: 24, review: 1, unmatched: 0 } },
      { id: 2, name: "TV Shows", type: "tv", language: "en", paths: ["/Volumes/Media/TV Shows"], counts: { items: 18, review: 0, unmatched: 0 } },
    ],
    home: {
      featured: items[0]!,
      rows: [
        { key: "continue", title: "Continue watching", items: [items[1]!] },
        { key: "recent-movies", title: "Recently added movies", items: items.filter((i) => i.kind === "movie") },
        { key: "recent-shows", title: "Recently added TV shows", items: items.filter((i) => i.kind === "series") },
      ],
    },
    items,
    history: items.slice(0, 3),
    collections,
    collectionDetails: {
      1: { collection: collections[0]!, items: items.slice(0, 3) },
      [-10]: { collection: collections[1]!, items: items.slice(0, 2) },
    },
    titles,
    people,
    searchPeople: [{ id: 1, name: "Amy Adams", photo: makeAvatar("AA", "#2563eb") }],
    review: [
      {
        id: 2,
        kind: "movie",
        parentTitle: null,
        name: "Arrival",
        year: 2016,
        matchStatus: "matched",
        score: 0.96,
        matchedBy: "tmdb-title",
        tmdbId: 329865,
        fileName: "Arrival.2016.2160p.mkv",
        originalName: "Arrival (2016)",
        poster: items[1]!.poster,
        reason: null,
        candidates: [],
      },
    ],
    sessions: [
      {
        id: 1,
        userId: 1,
        username: "Jane Doe",
        deviceId: 1,
        deviceName: "MacBook Pro",
        itemId: 2,
        itemTitle: "Arrival",
        itemKind: "movie",
        parentTitle: null,
        seasonNumber: null,
        episodeNumber: null,
        fileId: 1002,
        position: 3200,
        duration: 6960,
        paused: false,
        status: "playing",
        stopRequested: false,
        client: "Flux Web 0.0.67",
        ip: "192.168.1.24",
        startedAt: MINUTES_AGO(18),
        updatedAt: MINUTES_AGO(0),
        active: true,
      },
    ],
    trickplay: { running: false, queued: 0, activeFileId: null, total: 42, ready: 38, failed: 0, ffmpegAvailable: true },
    optimizer: { enabled: true, running: false, paused: false, queued: 0, current: null, counts: { ready: 12 }, cacheBytes: 2.4 * 1024 ** 3 },
    settings: baseSettings(),
    logs: [
      JSON.stringify({ ts: MINUTES_AGO(4), level: "info", component: "scanner", message: "Scan finished for Movies (24 titles)" }),
      JSON.stringify({ ts: MINUTES_AGO(2), level: "warn", component: "metadata", message: "Rate limit approaching for TMDB API", context: { retryAfterMs: 1200 } }),
    ],
    crashes: [],
    matchSearch: {
      results: [
        { tmdbId: 329865, type: "movie", title: "Arrival", year: 2016, overview: "Taking place after alien crafts land around the globe.", poster: items[1]!.poster },
      ],
    },
  };
}

function makeWorstState(): BreakUiState {
  const admin: AccountUser = {
    id: 1,
    username: "Aleksandra Wiśniewska-Kowalczyk",
    role: "admin",
    disabled: false,
    maxAge: null,
    blockUnrated: false,
    avatar: BROKEN_IMAGE_URL, // Tests 404 avatar fallback
  };
  const users: AccountUser[] = [
    admin,
    { id: 2, username: "bartholomew.fitzgerald@northwind-industries-holdings.example.com", role: "user", disabled: false, maxAge: 16, blockUnrated: true, avatar: PANORAMA_IMAGE },
    { id: 3, username: "Christopher Alexander Montgomery III", role: "user", disabled: true, maxAge: 12, blockUnrated: false, avatar: null },
    { id: 4, username: "🦊 Fox", role: "user", disabled: false, maxAge: null, blockUnrated: false, avatar: null },
    { id: 5, username: "\u{1F469}\u{1F3FD}\u200D\u{1F4BB} Priya", role: "user", disabled: false, maxAge: 7, blockUnrated: true, avatar: null },
    { id: 6, username: "Đặng Thị Ngọc Hân", role: "user", disabled: false, maxAge: null, blockUnrated: false, avatar: TALL_IMAGE },
    { id: 7, username: "王秀英", role: "user", disabled: false, maxAge: null, blockUnrated: false, avatar: null },
    { id: 8, username: "نور الهدى عبد الرحمن", role: "user", disabled: false, maxAge: 0, blockUnrated: true, avatar: null },
    { id: 9, username: "J", role: "user", disabled: false, maxAge: null, blockUnrated: false, avatar: null },
    { id: 10, username: "   ", role: "user", disabled: false, maxAge: null, blockUnrated: false, avatar: null },
    { id: 11, username: "dana", role: "admin", disabled: false, maxAge: null, blockUnrated: false, avatar: null },
  ];

  const myDevice: AuthDevice = {
    id: 1,
    deviceId: "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f",
    name: "Living Room Ultra-Wide Workstation — Benachrichtigungseinstellungen (Safari macOS 26)",
    createdAt: "1970-01-01 00:00:00",
    lastSeen: FUTURE_ISO,
    lastIp: "2001:0db8:85a3:0000:0000:8a2e:0370:7334",
    revoked: false,
  };

  const items: ItemCard[] = [
    makeItem(1, {
      name: LONG_TITLE,
      year: 2027,
      rating: 9.8,
      runtime: 1284, // 21h 24m
      genres: LONG_GENRES,
      logo: DARK_LOGO_TRANSPARENT, // Invisible on dark mode!
      backdrop: PANORAMA_IMAGE,
      poster: TALL_IMAGE,
      overview: LONG_OVERVIEW,
      playSubtitle: "S12E104 · Season Finale (Extended Directors Cut)",
      watch: { position: 70000, duration: 77040, played: false, percent: 142 },
      watchedAt: FUTURE_ISO,
      libraryFolder: "/Volumes/NAS-Northwind-Holdings/Shared/Media/Movies/4K-HDR-Remux-Archive-2026",
    }),
    makeItem(2, {
      name: UNBREAKABLE_TITLE,
      year: 2025,
      rating: 0,
      runtime: 1,
      genres: ["customer-feedback-from-enterprise-onboarding", "Benachrichtigungseinstellungen", "Paramètres de confidentialité et de sécurité"],
      poster: BROKEN_IMAGE_URL,
      backdrop: BROKEN_IMAGE_URL,
      overview: "https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved&version=12",
      watch: { position: 15, duration: 15, played: false, percent: -3 },
      watchedAt: "1970-01-01 00:00:00",
      libraryFolder: "/mnt/unbreakable_path_without_any_spaces_or_slashes_at_all_version_final_v12",
    }),
    makeItem(3, {
      name: DIACRITICS_TITLE,
      kind: "series",
      year: 2024,
      rating: 10,
      runtime: 99,
      genres: ["Lịch sử", "Tài liệu", "Gia đình"],
      poster: null,
      backdrop: null,
      overview: "Đặng Thị Ngọc Hân — câu chuyện đầy cảm xúc với rất nhiều dấu tiếng Việt chồng lên nhau.",
      watch: { position: 3200, duration: 3600, played: true, percent: 100 },
      watchedAt: "2025-12-31T23:30:00-08:00",
    }),
    makeItem(4, {
      name: CJK_TITLE,
      year: 2001,
      rating: 8.6,
      runtime: 125,
      genres: ["アニメーション", "ファンタジー", "アドベンチャー"],
      poster: makePoster("千と千尋", "#0891b2"),
      watchedAt: DAYS_AGO(365 * 3),
    }),
    makeItem(5, {
      name: RTL_TITLE,
      year: 2023,
      rating: 7.4,
      runtime: 140,
      genres: ["دراما", "مغامرة"],
      poster: makePoster("نور الهدى", "#be123c"),
      watchedAt: NOW_ISO,
    }),
    makeItem(6, {
      name: ESCAPING_TITLE,
      year: 2020,
      rating: 0.30000000000000004,
      runtime: 0,
      genres: ["<b>Tag</b>", "&amp; Drama"],
      poster: makePoster("XSS", "#65a30d"),
      overview: `<img src=x onerror=alert(1)> **markdown** &amp; entities`,
    }),
    makeItem(7, {
      name: NEWLINE_TITLE,
      year: 1999,
      rating: 5.5,
      runtime: 88,
      genres: ["Drama"],
      poster: PANORAMA_IMAGE,
    }),
    makeItem(8, {
      name: "A",
      year: 2026,
      rating: null,
      runtime: null,
      genres: [],
      overview: null,
      poster: null,
      backdrop: null,
    }),
    makeItem(9, {
      name: "",
      year: null,
      rating: null,
      runtime: null,
      genres: [],
      overview: "   ",
      poster: null,
    }),
    makeItem(10, {
      name: "Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf",
      year: 2025,
      rating: 6.1,
      runtime: 62,
      genres: ["Documentary"],
    }),
  ];

  // Expand to 25 items so Top 10 + horizontal shelves overflow
  for (let i = 11; i <= 25; i++) {
    items.push(
      makeItem(i, {
        name: i % 3 === 0 ? "Duplicate Title Name" : `Episode Archive Entry #${i} — Extended Edition`,
        year: 2000 + i,
        rating: Number(((i * 0.7) % 10).toFixed(1)),
        runtime: i * 17,
        genres: [LONG_GENRES[i % LONG_GENRES.length]!],
      }),
    );
  }

  const manySeasons = Array.from({ length: 14 }, (_, idx) => ({
    id: idx + 1,
    number: idx + 1,
    name: idx === 0 ? "Season 1: The Complete Extended Archival Edition" : `Season ${idx + 1}`,
    poster: items[0]!.poster,
  }));

  const manyEpisodes: ItemCard[] = manySeasons.flatMap((s) =>
    Array.from({ length: 3 }, (_, eIdx) =>
      makeItem(s.number * 1000 + eIdx, {
        kind: "episode",
        name:
          eIdx === 0
            ? `S${String(s.number).padStart(2, "0")}E01 · ${LONG_TITLE}`
            : eIdx === 1
              ? `S${String(s.number).padStart(2, "0")}E02 · ${UNBREAKABLE_TITLE}`
              : `S${String(s.number).padStart(2, "0")}E03 · ${DIACRITICS_TITLE}`,
        parentId: 3,
        parentPublicId: "item-3",
        parentTitle: DIACRITICS_TITLE,
        seasonNumber: s.number,
        episodeNumber: eIdx + 1,
        runtime: eIdx === 0 ? 1284 : 42,
        poster: eIdx === 1 ? BROKEN_IMAGE_URL : eIdx === 0 ? PANORAMA_IMAGE : TALL_IMAGE,
        watch: eIdx === 0 ? { position: 200, duration: 77040, played: false, percent: 142 } : null,
      }),
    ),
  );

  const titles: Record<string, TitleDetail> = {};
  for (const item of items) {
    titles[item.publicId] = makeTitleDetail(item, {
      logo: item.id === 1 ? DARK_LOGO_TRANSPARENT : null,
      unmatched: item.id === 1 || item.id === 2,
      matchReason:
        item.id === 1
          ? "Multiple conflicting matches across northwind-industries-holdings-archive-2026-part-xii-directors-extended-cut.mkv with score below threshold (0.42)"
          : item.id === 2
            ? "Unbreakable_filename_with_no_year_or_separator_and_very_long_metadata_reason_string_exceeding_container_width"
            : null,
      cast: [
        { id: 1, name: "Aleksandra Wiśniewska-Kowalczyk", character: "Chief Archivist of the Maritime Conservatory", photo: BROKEN_IMAGE_URL },
        { id: 2, name: "Christopher Alexander Montgomery III", character: "bartholomew.fitzgerald@northwind-industries-holdings.example.com", photo: null },
        { id: 3, name: "🦊 Fox", character: "Narrator", photo: null },
        { id: 4, name: "\u{1F469}\u{1F3FD}\u200D\u{1F4BB} Priya", character: "Lead Engineer", photo: null },
        { id: 5, name: "Đặng Thị Ngọc Hân", character: "Hội trưởng", photo: TALL_IMAGE },
        { id: 6, name: "王秀英", character: "湯婆婆", photo: PANORAMA_IMAGE },
        { id: 7, name: "نور الهدى عبد الرحمن", character: "الراوية", photo: null },
        { id: 8, name: "", character: "Uncredited", photo: null },
        { id: 9, name: "J", character: "Extra", photo: null },
        ...Array.from({ length: 16 }, (_, idx) => ({
          id: 10 + idx,
          name: `María José de la Cruz y Fernández #${idx + 1}`,
          character: "Ensemble Cast Member",
          photo: null,
        })),
      ],
      extras: Array.from({ length: 12 }, (_, idx) => ({
        provider: "youtube",
        key: `extra-${idx}`,
        name: idx === 0 ? LONG_TITLE : `Featurette ${idx + 1} — Extended Archival Breakdown`,
        type: idx % 2 === 0 ? "Behind the Scenes" : "Extended Documentary Featurette",
      })),
      parts: Array.from({ length: 10 }, (_, idx) => ({ number: idx + 1, fileId: 9000 + idx })),
      seasons: item.kind === "series" ? manySeasons : null,
      episodes: item.kind === "series" ? manyEpisodes : null,
      file:
        item.kind === "series"
          ? null
          : {
              fileId: item.fileId ?? 1001,
              itemId: item.id,
              container: "matroska,webm",
              videoCodec: "hevc_main10_hdr10plus_dolby_vision",
              videoProfile: "Profile 8.1 Level 5.1 High Tier",
              width: 7680,
              height: 4320,
              fps: 60,
              hdr: "Dolby Vision Profile 8.1",
              size: 1234567890123, // ~1149.78 GB
              duration: 77040,
              subtitleCount: 1284,
              analysisStatus: "done",
              analysisError: null,
              likelyPlayPath: "transcode",
              likelyPlayReason: "Codec unsupported by browser.",
              audio: [
                { codec: "truehd_atmos_7_1", channels: 8, language: "eng", isDefault: true },
                { codec: "dts_hd_ma_5_1", channels: 6, language: "fra", isDefault: false },
                { codec: "eac3_joc", channels: 6, language: "jpn", isDefault: false },
                { codec: "flac", channels: 2, language: "deu", isDefault: false },
                { codec: "opus", channels: 2, language: "vie", isDefault: false },
              ],
            },
    });
    titles[String(item.id)] = titles[item.publicId]!;
  }

  const collections: CollectionSummary[] = [
    { id: 1, name: LONG_TITLE, description: LONG_OVERVIEW, count: 1284, poster: BROKEN_IMAGE_URL, source: "custom", contains: true },
    { id: 2, name: UNBREAKABLE_TITLE, description: null, count: 1, poster: PANORAMA_IMAGE, source: "custom", contains: false },
    { id: 3, name: DIACRITICS_TITLE, description: null, count: 0, poster: null, source: "custom", contains: false },
    { id: 4, name: ESCAPING_TITLE, description: null, count: 1000000, poster: TALL_IMAGE, source: "tmdb", contains: false },
    ...Array.from({ length: 18 }, (_, i) => ({
      id: 10 + i,
      name: i % 2 === 0 ? `Collection ${i + 1}` : RTL_TITLE,
      description: null,
      count: i,
      poster: null,
      source: (i % 3 === 0 ? "tmdb" : "custom") as "tmdb" | "custom",
      contains: false,
    })),
  ];

  const people: Record<number, PersonDetail> = {
    1: {
      person: { id: 1, name: "Aleksandra Wiśniewska-Kowalczyk — Christopher Alexander Montgomery III", photo: BROKEN_IMAGE_URL },
      items: items.slice(0, 12),
    },
    2: {
      person: { id: 2, name: "Đặng Thị Ngọc Hân", photo: TALL_IMAGE },
      items: [items[0]!],
    },
  };

  const review: ReviewEntry[] = [
    {
      id: 1,
      kind: "movie",
      parentTitle: null,
      name: LONG_TITLE,
      year: 2027,
      matchStatus: "review",
      score: 0.421234,
      matchedBy: "filename-heuristic-v2",
      tmdbId: null,
      fileName: "Q3 Board Deck — FINAL (revised) v12 [approved by legal].mkv",
      originalName: "IMG_20250914_183022_HDR_portrait_edited_edited.HEIC",
      poster: BROKEN_IMAGE_URL,
      reason: "Ambiguous match between 14 titles with identical name and year",
      candidates: [
        { tmdbId: 101, tmdbType: "movie", title: LONG_TITLE, year: 2027, score: 0.62, reason: "Exact year, partial unbreakable token overlap across 48 characters", poster: PANORAMA_IMAGE },
        { tmdbId: 102, tmdbType: "movie", title: "Show - S01E03.mkv", year: 2025, score: 0.41, reason: "Episode pattern detected inside movie library", poster: null },
      ],
    },
    {
      id: 2,
      kind: "movie",
      parentTitle: null,
      name: UNBREAKABLE_TITLE,
      year: 2025,
      matchStatus: "unmatched",
      score: null,
      matchedBy: null,
      tmdbId: null,
      fileName: "bartholomew.fitzgerald_northwind_industries_holdings_2025_remux_final_final_v12.mkv",
      originalName: UNBREAKABLE_TITLE,
      poster: null,
      reason: "No match found",
      candidates: [],
    },
    {
      id: 3,
      kind: "movie",
      parentTitle: null,
      name: DIACRITICS_TITLE,
      year: 2024,
      matchStatus: "matched",
      score: 0.99,
      matchedBy: "tmdb-external-id-with-very-long-label",
      tmdbId: 999888777,
      fileName: "Show - S01E03.mkv",
      originalName: DIACRITICS_TITLE,
      poster: TALL_IMAGE,
      reason: null,
      candidates: [],
    },
  ];

  const sessions: PlaybackSessionInfo[] = [
    {
      id: 1,
      userId: 1,
      username: "Aleksandra Wiśniewska-Kowalczyk",
      deviceId: 1,
      deviceName: myDevice.name,
      itemId: 1,
      itemTitle: LONG_TITLE,
      itemKind: "episode",
      parentTitle: DIACRITICS_TITLE,
      seasonNumber: 12,
      episodeNumber: 104,
      fileId: 1001,
      position: 70000,
      duration: 77040,
      paused: false,
      status: "playing",
      stopRequested: false,
      client: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) FluxWeb/0.0.67-build.2076",
      ip: "2001:0db8:85a3:0000:0000:8a2e:0370:7334",
      startedAt: "1970-01-01 00:00:00",
      updatedAt: FUTURE_ISO,
      active: true,
    },
    ...Array.from({ length: 14 }, (_, i) => ({
      id: 10 + i,
      userId: 2,
      username: "bartholomew.fitzgerald@northwind-industries-holdings.example.com",
      deviceId: 2,
      deviceName: "Old Android Phone",
      itemId: 2,
      itemTitle: UNBREAKABLE_TITLE,
      itemKind: "movie",
      parentTitle: null,
      seasonNumber: null,
      episodeNumber: null,
      fileId: 1002,
      position: 100,
      duration: 600,
      paused: true,
      status: "ended",
      stopRequested: false,
      client: null,
      ip: "10.0.0.1",
      startedAt: DAYS_AGO(i + 2),
      updatedAt: DAYS_AGO(i + 1),
      active: false,
    })),
  ];

  const logs: string[] = [
    JSON.stringify({
      ts: "2027-01-01T22:36:57Z",
      level: "error",
      component: "metadata_hydration_worker_v2_northwind",
      message: `Failed to fetch https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved for ${UNBREAKABLE_TITLE}`,
      context: { error: "TypeError: Cannot read properties of undefined", retries: 1284, user: "Đặng Thị Ngọc Hân" },
    }),
    JSON.stringify({
      ts: "1970-01-01T00:00:00Z",
      level: "warn",
      component: "scanner",
      message: `${ESCAPING_TITLE} — ${NEWLINE_TITLE}`,
      context: { path: "/Volumes/NAS/Movies/IMG_20250914_183022_HDR_portrait_edited_edited.HEIC" },
    }),
    "Raw unstructured log line without JSON wrapper: bartholomew.fitzgerald@northwind-industries-holdings.example.com",
    ...Array.from({ length: 120 }, (_, idx) =>
      JSON.stringify({
        ts: MINUTES_AGO(idx),
        level: idx % 7 === 0 ? "error" : idx % 5 === 0 ? "warn" : idx % 3 === 0 ? "debug" : "info",
        component: idx % 2 === 0 ? "http" : "ffmpeg_transcoder",
        message: `Processed segment #${idx + 1} for ${idx % 4 === 0 ? DIACRITICS_TITLE : "media_stream"}`,
      }),
    ),
  ];

  return {
    status: {
      version: "0.0.67-beta.12+build.20760000",
      serverId: "flux-worst-01",
      adminAvailable: true,
      uptimeSeconds: 1284 * 3600,
      bind: "2001:0db8:85a3:0000:0000:8a2e:0370:7334",
      port: 8765,
      httpsPort: 8766,
      setupComplete: true,
      ownerCreated: true,
      hasTmdbToken: true,
      hasLibraries: true,
      scan: {
        scanId: 99,
        status: "running",
        libraryId: 1,
        libraryName: "Northwind Industries Holdings — Ultra HD Movies & Archival Documentaries",
        filesSeen: 12840,
        filesUpdated: 1024,
        issues: 42,
        currentFile: UNBREAKABLE_TITLE,
      },
      recentScans: [{ id: 99, status: "running", files_seen: 12840, issues: 42, started_at: NOW_ISO, finished_at: null }],
      optimizer: { enabled: true, running: true, paused: false, manuallyPaused: true, queued: 1284, current: { fileId: 1, progress: 1.42 }, counts: { ready: 1284 }, cacheBytes: 1234567890123 },
    },
    me: { user: admin, device: myDevice },
    users,
    rulesByUser: {
      1: [
        { scope: "library", target: "1", allowed: true },
        { scope: "folder", target: "/Volumes/NAS-Northwind-Holdings/Shared/Media/Movies/Benachrichtigungseinstellungen", allowed: false },
      ],
      2: [],
    },
    myDevices: [
      myDevice,
      { id: 2, deviceId: "dev-2", name: "iPhone", createdAt: DAYS_AGO(3), lastSeen: null, lastIp: null, revoked: true },
      { id: 3, deviceId: "dev-3", name: "bartholomew.fitzgerald@northwind-industries-holdings.example.com", createdAt: DAYS_AGO(100), lastSeen: DAYS_AGO(50), lastIp: "192.168.100.254", revoked: false },
      { id: 4, deviceId: "dev-4", name: "A", createdAt: DAYS_AGO(1), lastSeen: "not-a-date", lastIp: "127.0.0.1", revoked: false },
    ],
    allDevices: users.slice(0, 8).map((u, idx) => ({
      id: idx + 1,
      userId: u.id,
      deviceId: `dev-${idx + 1}`,
      name: idx === 0 ? myDevice.name : idx === 1 ? "Mobile — Đặng Thị Ngọc Hân" : "TV",
      createdAt: DAYS_AGO(idx * 10),
      lastSeen: idx === 0 ? FUTURE_ISO : idx === 1 ? null : DAYS_AGO(idx * 3),
      lastIp: idx === 0 ? "2001:0db8:85a3:0000:0000:8a2e:0370:7334" : `192.168.1.${idx + 10}`,
      revoked: idx % 3 === 2,
      username: u.username,
    })),
    certificate: { fingerprint: "AA:BB:CC:DD:EE:FF:".repeat(12) + "00:11" },
    pairingCode: { code: "000-001", expiresAt: FUTURE_ISO },
    libraries: [
      { id: 1, name: "Northwind Industries Holdings — Ultra HD Movies & Archival Documentaries", type: "movies", language: "en", paths: ["/Volumes/NAS-Northwind-Holdings/Shared/Media/Movies/4K-HDR-Remux-Archive-2026", "/mnt/extra_unbreakable_path_without_spaces_v12"], counts: { items: 1284000, review: 1284, unmatched: 42 } },
      { id: 2, name: "Đặng Thị Ngọc Hân — Phim Bộ Việt Nam", type: "tv", language: "vi", paths: ["/Volumes/Media/Phim"], counts: { items: 1, review: 1, unmatched: 1 } },
      { id: 3, name: "A", type: "movies", language: "ja", paths: ["/a"], counts: { items: 0, review: 0, unmatched: 0 } },
    ],
    home: {
      featured: items[0]!,
      rows: [
        { key: "continue", title: "Continue watching", items: items.slice(0, 6) },
        { key: "recent-movies", title: "Recently added movies & archival documentaries", items: items.slice(0, 12) },
        { key: "recent-shows", title: "Recently added TV shows", items: [items[2]!, ...items.slice(10, 15)] },
      ],
    },
    items,
    history: items.slice(0, 10),
    collections,
    collectionDetails: {
      1: { collection: collections[0]!, items: items.slice(0, 8) },
      2: { collection: collections[1]!, items: [items[1]!] },
      3: { collection: collections[2]!, items: [] },
      4: { collection: collections[3]!, items: items.slice(0, 4) },
    },
    titles,
    people,
    searchPeople: [
      { id: 1, name: "Aleksandra Wiśniewska-Kowalczyk — Christopher Alexander Montgomery III", photo: BROKEN_IMAGE_URL },
      { id: 2, name: "Đặng Thị Ngọc Hân", photo: TALL_IMAGE },
      { id: 3, name: "🦊 Fox", photo: null },
    ],
    review,
    sessions,
    trickplay: { running: true, queued: 1284, activeFileId: 1, total: 1284000, ready: 1024, failed: 1284, ffmpegAvailable: true },
    optimizer: { enabled: true, running: true, paused: false, manuallyPaused: true, queued: 1284, current: { fileId: 1, progress: 1.42 }, counts: { ready: 1284 }, cacheBytes: 1234567890123 },
    settings: { ...baseSettings(), prefetchMaxCacheMb: 500, prefetchMaxConcurrent: 10, optimizeMaxCacheGb: 100000 },
    logs,
    crashes: Array.from({ length: 12 }, (_, idx) => ({ id: `crash-${idx + 1}`, ts: idx === 0 ? "2025-12-31T23:30:00-08:00" : DAYS_AGO(idx) })),
    matchSearch: {
      results: [
        { tmdbId: 101, type: "movie", title: LONG_TITLE, year: 2027, overview: LONG_OVERVIEW, poster: BROKEN_IMAGE_URL },
        { tmdbId: 102, type: "movie", title: DIACRITICS_TITLE, year: 2024, overview: "Đặng Thị Ngọc Hân", poster: PANORAMA_IMAGE },
      ],
    },
  };
}

function makeEmptyState(): BreakUiState {
  const demo = makeDemoState();
  return {
    ...demo,
    status: { ...demo.status, hasLibraries: false, scan: null, recentScans: [] },
    users: [],
    myDevices: [],
    allDevices: [],
    certificate: { fingerprint: null },
    libraries: [],
    home: { featured: null, rows: [] },
    items: [],
    history: [],
    collections: [],
    collectionDetails: {},
    titles: {},
    people: {},
    searchPeople: [],
    review: [],
    sessions: [],
    trickplay: { running: false, queued: 0, activeFileId: null, total: 0, ready: 0, failed: 0, ffmpegAvailable: false },
    optimizer: { enabled: false, running: false, paused: false, queued: 0, current: null, counts: {}, cacheBytes: 0 },
    logs: [],
    crashes: [],
    matchSearch: { results: [] },
  };
}

function makeOneState(): BreakUiState {
  const demo = makeDemoState();
  const single = makeItem(1, { name: "Arrival", year: 2016, rating: 7.9, runtime: 116, genres: ["Sci-Fi"] });
  const col: CollectionSummary = { id: 1, name: "Solo Collection", description: "Exactly one item.", count: 1, poster: single.poster, source: "custom", contains: true };
  return {
    ...demo,
    users: [demo.me.user],
    myDevices: [demo.me.device],
    allDevices: [demo.allDevices[0]!],
    libraries: [{ id: 1, name: "Movies", type: "movies", language: "en", paths: ["/Volumes/Movies"], counts: { items: 1, review: 1, unmatched: 1 } }],
    home: { featured: single, rows: [{ key: "recent-movies", title: "Recently added", items: [single] }] },
    items: [single],
    history: [single],
    collections: [col],
    collectionDetails: { 1: { collection: col, items: [single] } },
    titles: { [single.publicId]: makeTitleDetail(single, { file: { ...makeTitleDetail(single).file!, subtitleCount: 1 } }), "1": makeTitleDetail(single, { file: { ...makeTitleDetail(single).file!, subtitleCount: 1 } }) },
    people: { 1: { person: { id: 1, name: "Amy Adams", photo: makeAvatar("AA", "#2563eb") }, items: [single] } },
    searchPeople: [{ id: 1, name: "Amy Adams", photo: makeAvatar("AA", "#2563eb") }],
    review: [demo.review[0]!],
    sessions: [demo.sessions[0]!],
    trickplay: { running: false, queued: 1, activeFileId: null, total: 1, ready: 1, failed: 1, ffmpegAvailable: true },
    logs: [demo.logs[0]!],
    crashes: [{ id: "crash-1", ts: NOW_ISO }],
  };
}

function makeHugeState(): BreakUiState {
  const demo = makeDemoState();
  const posterA = makePoster("Archive", "#2563eb");
  const posterB = makePoster("Cinema", "#7c3aed");
  const backdropA = makeBackdrop("Archive", "#1e3a8a");
  const items: ItemCard[] = Array.from({ length: 1200 }, (_, i) =>
    makeItem(i + 1, {
      name: i % 50 === 0 ? LONG_TITLE : `Film Entry ${i + 1}`,
      kind: i % 4 === 0 ? "series" : "movie",
      year: 1950 + (i % 77),
      rating: Number(((i % 100) / 10).toFixed(1)),
      runtime: 80 + (i % 120),
      poster: i % 2 === 0 ? posterA : posterB,
      backdrop: backdropA,
      genres: [LONG_GENRES[i % LONG_GENRES.length]!],
      watchlist: true,
      favorite: true,
    }),
  );
  const logs = Array.from({ length: 1200 }, (_, i) =>
    JSON.stringify({
      ts: MINUTES_AGO(i % 600),
      level: i % 10 === 0 ? "error" : i % 5 === 0 ? "warn" : "info",
      component: `worker-${i % 8}`,
      message: `Log line #${i + 1} processed successfully`,
    }),
  );
  const review: ReviewEntry[] = Array.from({ length: 500 }, (_, i) => ({
    id: i + 1,
    kind: "movie",
    parentTitle: null,
    name: `Title ${i + 1}`,
    year: 2020,
    matchStatus: i % 3 === 0 ? "matched" : i % 3 === 1 ? "review" : "unmatched",
    score: 0.72,
    matchedBy: "tmdb",
    tmdbId: 1000 + i,
    fileName: `title_${i + 1}.mkv`,
    originalName: `Title ${i + 1}`,
    poster: posterA,
    reason: "Multiple candidates",
    candidates: [],
  }));
  const collections: CollectionSummary[] = Array.from({ length: 200 }, (_, i) => ({
    id: i + 1,
    name: `Collection #${i + 1}`,
    description: null,
    count: i + 1,
    poster: posterA,
    source: i % 2 === 0 ? "custom" : "tmdb",
    contains: false,
  }));
  return {
    ...demo,
    home: {
      featured: items[0]!,
      rows: [
        { key: "continue", title: "Continue watching", items: items.slice(0, 20) },
        { key: "recent-movies", title: "Recently added movies", items: items.slice(0, 30) },
        { key: "recent-shows", title: "Recently added TV shows", items: items.filter((x) => x.kind === "series").slice(0, 30) },
      ],
    },
    items,
    history: items.slice(0, 200),
    collections,
    collectionDetails: { 1: { collection: collections[0]!, items: items.slice(0, 200) } },
    review,
    logs,
    trickplay: { running: false, queued: 1200, activeFileId: null, total: 1200, ready: 980, failed: 12, ffmpegAvailable: true },
    libraries: [
      { id: 1, name: "All Movies", type: "movies", language: "en", paths: ["/Volumes/Movies"], counts: { items: 900, review: 120, unmatched: 14 } },
      { id: 2, name: "All TV", type: "tv", language: "en", paths: ["/Volumes/TV"], counts: { items: 300, review: 40, unmatched: 6 } },
    ],
  };
}

export function buildBreakUiState(dataset: Exclude<BreakUiDataset, "off">): BreakUiState {
  if (dataset === "demo") return makeDemoState();
  if (dataset === "empty") return makeEmptyState();
  if (dataset === "one") return makeOneState();
  if (dataset === "huge") return makeHugeState();
  return makeWorstState();
}

export function filterItemsForQuery(items: ItemCard[], params: URLSearchParams): { items: ItemCard[]; total: number } {
  let list = items;
  const kind = params.get("kind");
  if (kind) list = list.filter((i) => i.kind === kind);
  const genre = params.get("genre");
  if (genre) list = list.filter((i) => i.genres.includes(genre));
  if (params.get("unwatched") === "true") list = list.filter((i) => !i.watch?.played);
  if (params.get("watchlist") === "true") list = list.filter((i) => Boolean(i.watchlist));
  if (params.get("favorite") === "true") list = list.filter((i) => Boolean(i.favorite));
  if (params.get("hidden") === "true") list = list.filter((i) => Boolean(i.hidden));
  const total = list.length;
  const offset = Number(params.get("offset") ?? 0) || 0;
  const limit = Number(params.get("limit") ?? 200) || 200;
  return { items: list.slice(offset, offset + limit), total };
}

export function filterReviewForQuery(review: ReviewEntry[], params: URLSearchParams): ReviewPayload {
  const status = params.get("status") ?? "attention";
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const counts = {
    all: review.length,
    attention: review.filter((r) => r.matchStatus !== "matched").length,
    matched: review.filter((r) => r.matchStatus === "matched").length,
    review: review.filter((r) => r.matchStatus === "review").length,
    unmatched: review.filter((r) => r.matchStatus === "unmatched").length,
  };
  let items = review;
  if (status === "attention") items = items.filter((r) => r.matchStatus !== "matched");
  else if (status !== "all") items = items.filter((r) => r.matchStatus === status);
  if (q) {
    items = items.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.fileName ?? "").toLowerCase().includes(q) ||
        (r.originalName ?? "").toLowerCase().includes(q),
    );
  }
  return { items: items.slice(0, 100), counts, filter: status, query: q };
}

export function buildSearchResponse(state: BreakUiState, q: string): SearchResponse {
  const needle = q.trim().toLowerCase();
  const titles = state.items.filter(
    (i) => i.kind !== "episode" && (needle === "*" || i.name.toLowerCase().includes(needle) || (i.overview ?? "").toLowerCase().includes(needle)),
  );
  const people = state.searchPeople.filter((p) => needle === "*" || p.name.toLowerCase().includes(needle));
  return {
    titles: needle ? (titles.length ? titles : state.items.slice(0, 6)) : [],
    episodes: [],
    people: needle ? (people.length ? people : state.searchPeople) : [],
    total: needle ? (titles.length || 6) + (people.length || state.searchPeople.length) : 0,
    query: q,
  };
}
