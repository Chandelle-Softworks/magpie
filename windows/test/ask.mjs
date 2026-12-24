// Runs something in a page of a Magpie started with --remote-debugging-port=9333, again and again until the
// answer starts right. Usage: node ask.mjs <part of the page's address> <expression> [start]
const [, , part, expression, start = ''] = process.argv;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page = null, said = '', pages = [];
for (let i = 0; !page && i < 60; i++) {
  try { pages = await fetch('http://127.0.0.1:9333/json').then((r) => r.json()); } catch (err) { pages = String(err.cause || err); }
  page = Array.isArray(pages) && pages.find((t) => t.webSocketDebuggerUrl && t.url.includes(part));
  if (!page) await sleep(500);
}
if (!page) { console.error(`No page like ${part} in`, Array.isArray(pages) ? pages.map((t) => `${t.type} ${t.url}`) : pages); process.exit(1); }
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => { socket.onopen = r; });
const ask = () => new Promise((r) => {
  socket.onmessage = (m) => { const { result } = JSON.parse(m.data); r(String(result.exceptionDetails ? result.exceptionDetails.exception.description : result.result.value)); };
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }));
});
for (let i = 0; i < 60; i++, await sleep(500)) if ((said = await ask()).startsWith(start)) { console.log(said); process.exit(0); }
console.error(`It kept saying: ${said}`);
process.exit(1);
