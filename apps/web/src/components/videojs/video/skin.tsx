"use client";

import "@/components/videojs/styles/video/neutral.css";
import type { ComponentProps, ReactNode } from "react";

import { BufferingIndicator } from "@/components/videojs/ui/buffering-indicator";
import { Container } from "@/components/videojs/ui/container";
import { ErrorDialog } from "@/components/videojs/ui/error-dialog";
import { Poster } from "@/components/videojs/ui/poster";
import { cn } from "@/lib/resolve-class-name";

import { VideoGestures } from "@/components/videojs/video/behaviors/gestures";
import { VideoHotkeys } from "@/components/videojs/video/behaviors/hotkeys";
import { VideoStatusIndicators } from "@/components/videojs/video/display/status-indicators";
import { NeutralVideoControls } from "@/components/videojs/video/layout/controls";

export interface VideoSkinProps
  extends Omit<NonNullable<ComponentProps<typeof Container>>, "children"> {
  children?: ReactNode;
  title?: string;
  subtitle?: string | null;
  /** Render the built-in Video.js error dialog. Off while a retry is recovering. */
  showErrorDialog?: boolean;
  renderPoster?: NonNullable<ComponentProps<typeof Poster>>["renderImage"];
  renderThumbnail?: NonNullable<ComponentProps<typeof NeutralVideoControls>>["renderThumbnail"];
  thumbnails?: NonNullable<ComponentProps<typeof NeutralVideoControls>>["thumbnails"];
  onSeekDragStart?: () => void;
  onSeekDragEnd?: () => void;
  serverAudioTracks?: NonNullable<ComponentProps<typeof NeutralVideoControls>>["serverAudioTracks"];
  selectedAudioIndex?: number;
  onSelectAudioTrack?: (index: number) => void;
  subtitleOffset?: number;
  onAdjustSubtitleOffset?: (delta: number) => void;
  onResetSubtitleOffset?: () => void;
  subtitlePosition?: number;
  onAdjustSubtitlePosition?: (delta: number) => void;
  onResetSubtitlePosition?: () => void;
  chapters?: NonNullable<ComponentProps<typeof NeutralVideoControls>>["chapters"];
  onSelectChapter?: (start: number) => void;
  versions?: NonNullable<ComponentProps<typeof NeutralVideoControls>>["versions"];
  selectedFileId?: number;
  onSelectVersion?: (fileId: number) => void;
  qualities?: NonNullable<ComponentProps<typeof NeutralVideoControls>>["qualities"];
  selectedQuality?: string;
  onSelectQuality?: (quality: string) => void;
}

export function VideoSkin({
  children,
  className,
  title,
  subtitle,
  showErrorDialog = true,
  renderPoster,
  renderThumbnail,
  thumbnails,
  onSeekDragStart,
  onSeekDragEnd,
  serverAudioTracks,
  selectedAudioIndex,
  onSelectAudioTrack,
  subtitleOffset,
  onAdjustSubtitleOffset,
  onResetSubtitleOffset,
  subtitlePosition,
  onAdjustSubtitlePosition,
  onResetSubtitlePosition,
  chapters,
  onSelectChapter,
  versions,
  selectedFileId,
  onSelectVersion,
  qualities,
  selectedQuality,
  onSelectQuality,
  ...props
}: VideoSkinProps = {}) {
  return (
    <Container
      className={cn("pointer-fine:not-data-controls-visible:cursor-none", className)}
      data-theme="neutral"
      data-preset="video"
      {...props}
    >
      {children}
      <Poster renderImage={renderPoster} />
      <BufferingIndicator />
      {showErrorDialog && <ErrorDialog />}

      <NeutralVideoControls
        title={title}
        subtitle={subtitle}
        renderThumbnail={renderThumbnail}
        thumbnails={thumbnails}
        onSeekDragStart={onSeekDragStart}
        onSeekDragEnd={onSeekDragEnd}
        serverAudioTracks={serverAudioTracks}
        selectedAudioIndex={selectedAudioIndex}
        onSelectAudioTrack={onSelectAudioTrack}
        subtitleOffset={subtitleOffset}
        onAdjustSubtitleOffset={onAdjustSubtitleOffset}
        onResetSubtitleOffset={onResetSubtitleOffset}
        subtitlePosition={subtitlePosition}
        onAdjustSubtitlePosition={onAdjustSubtitlePosition}
        onResetSubtitlePosition={onResetSubtitlePosition}
        chapters={chapters}
        onSelectChapter={onSelectChapter}
        versions={versions}
        selectedFileId={selectedFileId}
        onSelectVersion={onSelectVersion}
        qualities={qualities}
        selectedQuality={selectedQuality}
        onSelectQuality={onSelectQuality}
      />

      <VideoHotkeys />
      <VideoGestures />
      <VideoStatusIndicators />
    </Container>
  );
}
