import useFold from '../useFold';

// Facts under each other: a few words, then what they mean. On a phone a list shows its first
// three (index.css), and all of them when it is asked to.
export default function FactLines({ id, items, across }) {
  const { foldable, open, folded, button, toggle } = useFold();
  return (
    <>
      <dl id={id} className={across ? `fact-lines fact-lines-${across}` : 'fact-lines'} data-folded={folded}>
        {items.map(([term, text]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {foldable && (
        <button
          ref={button}
          type="button"
          className="landing-button landing-button-secondary fact-toggle"
          aria-controls={id}
          aria-expanded={open}
          onClick={toggle}
        >
          {open ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </>
  );
}
