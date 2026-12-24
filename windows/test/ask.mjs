// Runs something in a page of a Magpie started with --remote-debugging-port=9333, again and again until the
// answer matches. Usage: node ask.mjs <part of the page's address> <expression> [pattern]
const [, , part, expression, pattern = ''] = process.argv;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page = null, said = '';
for (let i = 0; !page && i < 60; i++) {
  page = (await fetch('http://127.0.0.1:9333/json').then((r) => r.json()).catch(() => [])).find((t) => t.type === 'page' && t.url.includes(part));
  if (!page) await sleep(500);
}
if (!page) { console.error(`No page like ${part}`); process.exit(1); }
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => { socket.onopen = r; });
const ask = () => new Promise((r) => {
  socket.onmessage = (m) => { const { result } = JSON.parse(m.data); r(String(result.exceptionDetails ? result.exceptionDetails.exception.description : result.result.value)); };
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }));
});
for (let i = 0; i < 60; i++, await sleep(500)) if (new RegExp(pattern).test(said = await ask())) { console.log(said); process.exit(0); }
console.error(`It kept saying: ${said}`);
process.exit(1);
