/// Reports which sides of a horizontal scroller have more content.
import { useEffect, useState, type RefObject } from "react";

export function useScrollEdges(scroller: RefObject<HTMLElement | null>, items: unknown) {
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;

    const updateScrollEdges = () => {
      const maxScroll = element.scrollWidth - element.clientWidth;
      setScrollEdges({
        left: element.scrollLeft > 1,
        right: maxScroll > 1 && element.scrollLeft < maxScroll - 1,
      });
    };

    updateScrollEdges();
    element.addEventListener("scroll", updateScrollEdges, { passive: true });
    window.addEventListener("resize", updateScrollEdges);

    const observer = new ResizeObserver(updateScrollEdges);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);

    return () => {
      element.removeEventListener("scroll", updateScrollEdges);
      window.removeEventListener("resize", updateScrollEdges);
      observer.disconnect();
    };
  }, [scroller, items]);

  return scrollEdges;
}
