// Stage 49: the beat of live media through the relay, and of a room that is watched
// (client/live-relay.js). A browser slows the timers of a page in the background to one a
// second, and a device that shows its screen is usually looking at another page; the timers of
// a worker keep their pace. It beats every so many milliseconds, or rests when told 0.

let beating;

onmessage = ({ data: every }) => {
  clearInterval(beating);
  if (every) beating = setInterval(() => postMessage(Date.now()), every);
};
