"use client";

import type { MouseEventHandler } from "react";
import { FullscreenButton as FullscreenButtonPrimitive } from "@videojs/react";
import { Fullscreen, FullscreenExit } from "@keyline-icons/react";

import { Button } from "@/components/videojs/ui/button";
import { cn } from "@/lib/resolve-class-name";

export interface FullscreenButtonProps {
  className?: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
}

function FullscreenIcons() {
  return (
    <>
      <Fullscreen
        aria-hidden
        className={cn(
          "col-start-1 row-start-1 size-media-icon drop-shadow-media-icon [text-shadow:inherit]",
          "transition-[opacity,scale] duration-media-base ease-out",
          "opacity-0 group-not-data-fullscreen/fullscreen:scale-100 group-not-data-fullscreen/fullscreen:opacity-100",
        )}
      />
      <FullscreenExit
        aria-hidden
        className={cn(
          "col-start-1 row-start-1 size-media-icon drop-shadow-media-icon [text-shadow:inherit]",
          "transition-[opacity,scale] duration-media-base ease-out",
          "opacity-0 group-data-fullscreen/fullscreen:scale-100 group-data-fullscreen/fullscreen:opacity-100",
        )}
      />
    </>
  );
}

export function FullscreenButton({ className, onClick }: FullscreenButtonProps = {}) {
  return (
    <FullscreenButtonPrimitive
      render={<Button />}
      className={cn("group/fullscreen", className)}
      onClick={onClick}
    >
      <FullscreenIcons />
    </FullscreenButtonPrimitive>
  );
}
