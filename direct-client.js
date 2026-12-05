// Direct mode's calls to the API, through the official SDK (@anthropic-ai/sdk). Kept apart from
// direct.js so the request building can be tested without the package or a key.
const fs = require('fs');
const path = require('path');

const FILE_TTL_SECONDS = 7 * 86400; // uploaded files are removed by the API after a week
const MIME = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const mimeOf = (file) => MIME[path.extname(file).toLowerCase()] || null;
const TEXT_LIMIT = 2 * 1024 * 1024;

// A file to send as text. Refuses what cannot be read as text, with a reason a person can act on.
function readText(file) {
  const size = fs.statSync(file).size;
  if (size > TEXT_LIMIT) throw new Error(`${path.basename(file)} is ${(size / 1048576).toFixed(1)} MB; text files over 2 MB are not sent. Select the part you need instead.`);
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes('\u0000')) throw new Error(`${path.basename(file)} is not a text file. Direct mode takes text, PDFs and images; convert other formats to text or PDF first.`);
  return text;
}
// True for the SDK's 404: a file or batch id this key's workspace does not know.
const isNotFound = (sdk, error) => { const A = sdk.default || sdk; return !!A.NotFoundError && error instanceof A.NotFoundError; };

function loadSdk() {
  try { return require('@anthropic-ai/sdk'); } catch {
    throw new Error('Direct mode needs the @anthropic-ai/sdk package, which is not installed with this extension. Run "npm install" in the extension folder.');
  }
}
const makeClient = (sdk, apiKey) => new (sdk.default || sdk)({ apiKey });

// Run one request now. Streamed, so a long answer does not hit a request timeout; resolves to the whole message.
function runNow(client, request) {
  const messages = request.beta ? client.beta.messages : client.messages;
  return messages.stream(request.params).finalMessage();
}

// Upload a PDF or image once so later requests can refer to it by id. Resolves to { id, title, kind }.
async function uploadFile(sdk, client, file) {
  const type = mimeOf(file);
  if (!type) throw new Error(`${path.basename(file)} is not a PDF or an image. Text files are sent as text, not uploaded.`);
  const uploaded = await client.files.upload({
    file: await sdk.toFile(fs.createReadStream(file), path.basename(file), { type }),
    expires_in_seconds: FILE_TTL_SECONDS,
  });
  return { id: uploaded.id, title: path.basename(file), kind: type === 'application/pdf' ? 'document' : 'image', expiresAt: Date.now() + FILE_TTL_SECONDS * 1000 };
}

const createBatch = (client, entries) => client.messages.batches.create({ requests: entries });
const getBatch = (client, id) => client.messages.batches.retrieve(id);
async function batchResults(client, id) {
  const out = [];
  for await (const entry of await client.messages.batches.results(id)) out.push(entry);
  return out;
}

// A message a person can act on, from the SDK's typed errors (most specific first).
function explain(sdk, error) {
  const A = sdk.default || sdk;
  if (A.AuthenticationError && error instanceof A.AuthenticationError) return 'The API key was rejected. Set it again with "API Chat: Set API Key".';
  if (A.PermissionDeniedError && error instanceof A.PermissionDeniedError) return 'This API key is not allowed to do that: ' + error.message;
  if (A.NotFoundError && error instanceof A.NotFoundError) return 'Not found (a model, file or batch id the API does not know): ' + error.message;
  if (A.RateLimitError && error instanceof A.RateLimitError) return 'Rate limited after the automatic retries. Try again in a minute.';
  if (A.BadRequestError && error instanceof A.BadRequestError) return 'The API refused the request: ' + error.message;
  if (A.APIConnectionError && error instanceof A.APIConnectionError) return 'Could not reach the API. Check the network connection.';
  if (A.APIError && error instanceof A.APIError) return `API error ${error.status}: ${error.message}`;
  return String((error && error.message) || error);
}

module.exports = { loadSdk, makeClient, runNow, uploadFile, createBatch, getBatch, batchResults, explain, mimeOf, readText, isNotFound, FILE_TTL_SECONDS };
