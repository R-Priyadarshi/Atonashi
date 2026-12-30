import { useEffect, useRef, useState } from 'react';

// What is long on a small screen opens with its first lines and a button for the rest. The page
// as served shows everything: the fold starts once the page has come to life, so a browser
// without JavaScript never loses a line.
export default function useFold() {
  const [foldable, setFoldable] = useState(false);
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  useEffect(() => setFoldable(true), []);

  const toggle = () => {
    // Folding moves the button up the page; keep it where the reader is looking.
    if (open) requestAnimationFrame(() => button.current?.scrollIntoView({ block: 'center' }));
    setOpen(!open);
  };

  return { foldable, open, folded: foldable && !open ? '' : undefined, button, toggle };
}
