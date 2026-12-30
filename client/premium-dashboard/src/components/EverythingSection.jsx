import { useEffect } from 'react';
import { everything, showInGuide } from '../everything';
import GuideLink from './GuideLink';
import { Head } from './LiveSection';

// All of it at a glance: a name and a few words for each thing, one press away from how it works.
// Each group hangs on the line of the mark, one device at each end (index.css).
export default function EverythingSection() {
  // One of them opened in a tab of its own: the page begins at its entry, under the intro already, and goes on
  // from there once the intro has let go of it.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id.startsWith('guide-') || !document.getElementById(id)) return undefined;
    const show = () => showInGuide(id, 'instant');
    show();
    window.addEventListener('atonashi:preloader-complete', show);
    return () => window.removeEventListener('atonashi:preloader-complete', show);
  }, []);

  return (
    <section id="everything" className="landing-section landing-scroll-anchor">
      <div className="landing-container">
        <Head kicker="At a glance" title="Everything it does.">Press any of it to read how it works.</Head>
        <div className="index-groups">
          {everything.map(([group, items]) => (
            <div key={group} className="index-group" data-reveal>
              <h3>{group}</h3>
              <ul className="index-list">
                {items.map(([name, words, ...to]) => (
                  <li key={name}>
                    <GuideLink to={to}>
                      <strong>{name}</strong>
                      <span>{words}</span>
                    </GuideLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
