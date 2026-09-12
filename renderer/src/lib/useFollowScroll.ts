import { useLayoutEffect, useRef } from 'react';

// Within this many pixels of the bottom, the view keeps following new content.
const FOLLOW_THRESHOLD = 80;

/**
 * Keeps a scroll container on its newest content: always when an item is added, and on
 * other updates (such as a streaming reply) unless the reader has scrolled up.
 */
export function useFollowScroll(itemCount: number, content: unknown) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const countRef = useRef(0);

  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const added = itemCount > countRef.current;
    countRef.current = itemCount;
    if (added || followRef.current) {
      container.scrollTop = container.scrollHeight;
      followRef.current = true;
    }
  }, [itemCount, content]);

  const onScroll = () => {
    const container = scrollRef.current;
    if (!container) return;
    followRef.current = container.scrollHeight - container.scrollTop - container.clientHeight < FOLLOW_THRESHOLD;
  };

  return { scrollRef, onScroll };
}
