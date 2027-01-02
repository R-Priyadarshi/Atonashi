/**
 * What the page fetches later
 *
 * Large parts that nobody needs at once follow as soon as the page has started. Everyone fetches them,
 * used or not: what is fetched says nothing about what a person does here.
 *
 * What was lost on the way is asked for again the next time, at an address of its own: some browsers
 * keep a file that could not be fetched as failed under the address it had.
 */

/**
 * A function that gives what `fetchIt(attempt)` fetches, and fetches it once however often it is called.
 * `attempt` goes behind the address: nothing at first, and something new each time it was lost.
 */
export function fetchedOnce(fetchIt) {
  let coming = null;
  let lost = 0;
  return () => {
    coming ||= fetchIt(lost ? `?attempt=${lost}` : '').catch((err) => {
      coming = null;
      lost += 1;
      throw err;
    });
    return coming;
  };
}
