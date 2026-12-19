#import <CoreServices/CoreServices.h>
#import <Foundation/Foundation.h>
#include <atomic>

extern "C" bool flux_is_library_file(const char *path);

// The stream retains its callback state until queued deliveries finish.
@interface FluxLibraryWatch : NSObject {
@public
    FSEventStreamRef stream;
    std::atomic<bool> changed;
}
@end
@implementation FluxLibraryWatch
@end

static void libraryEvents(ConstFSEventStreamRef, void *info, size_t count, void *paths,
                          const FSEventStreamEventFlags flags[], const FSEventStreamEventId[]) {
    auto watch = (__bridge FluxLibraryWatch *)info;
    auto names = static_cast<char **>(paths);
    for (size_t i = 0; i < count; ++i) {
        auto f = flags[i];
        // Moving a populated directory may only report the directory itself.
        // Ignore Finder tags, permissions and other metadata-only changes.
        auto moved = f & (kFSEventStreamEventFlagItemCreated | kFSEventStreamEventFlagItemRemoved |
                          kFSEventStreamEventFlagItemRenamed);
        if ((f & (kFSEventStreamEventFlagMustScanSubDirs | kFSEventStreamEventFlagRootChanged)) ||
            (moved && (f & kFSEventStreamEventFlagItemIsDir)) ||
            ((moved || (f & kFSEventStreamEventFlagItemModified)) && flux_is_library_file(names[i]))) {
            watch->changed.store(true);
            return;
        }
    }
}

extern "C" void *flux_watch_library(const char *const *paths, size_t count) {
    @autoreleasepool {
        NSMutableArray *roots = [NSMutableArray arrayWithCapacity:count];
        for (size_t i = 0; i < count; ++i) {
            NSString *path = [NSString stringWithUTF8String:paths[i]];
            if (path) [roots addObject:path];
        }
        if (!roots.count) return nullptr;
        auto watch = [FluxLibraryWatch new];
        watch->changed.store(false);
        FSEventStreamContext context = {0, (__bridge void *)watch, CFRetain, CFRelease, nullptr};
        watch->stream = FSEventStreamCreate(nullptr, libraryEvents, &context,
            (__bridge CFArrayRef)roots, kFSEventStreamEventIdSinceNow, 1.0,
            kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagWatchRoot);
        if (!watch->stream) return nullptr;
        FSEventStreamSetDispatchQueue(watch->stream,
            dispatch_get_global_queue(QOS_CLASS_UTILITY, 0));
        if (!FSEventStreamStart(watch->stream)) {
            FSEventStreamInvalidate(watch->stream);
            FSEventStreamRelease(watch->stream);
            return nullptr;
        }
        return (__bridge_retained void *)watch;
    }
}

extern "C" bool flux_take_library_change(void *handle) {
    return ((__bridge FluxLibraryWatch *)handle)->changed.exchange(false);
}

extern "C" void flux_stop_library_watch(void *handle) {
    auto watch = (__bridge_transfer FluxLibraryWatch *)handle;
    FSEventStreamStop(watch->stream);
    FSEventStreamInvalidate(watch->stream);
    FSEventStreamRelease(watch->stream);
}
