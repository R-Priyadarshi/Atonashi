import { guideId, showInGuide } from '../everything';

// Leads to an entry of the guide: its chapter, and its name there.
export default function GuideLink({ to, children }) {
  const show = (event) => {
    // With one of these keys held, a link opens elsewhere, as links do.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showInGuide(event.currentTarget.hash.slice(1));
  };
  return <a href={`#${guideId(...to)}`} onClick={show}>{children}</a>;
}
