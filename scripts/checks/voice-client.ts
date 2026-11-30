// Checks web/src/api/client.ts in Node with a fake fetch:
//   - the SSE parser across awkward chunk splits (mid UTF-8 character, mid \r\n)
//   - streamTutor: error mapping, network failure, a cut-off stream, abort, the AsyncIterable form
//   - keyless fallbacks: fetchConfig offline, synthesizeSpeech null, transcribeAudio { error }
//
//   server/node_modules/.bin/tsx scripts/checks/voice-client.ts

import {
  fetchConfig,
  fetchPack,
  ServerSentEventParser,
  streamTutor,
  synthesizeSpeech,
  transcribeAudio,
  tutorEventStream,
} from "../../web/src/api/client";
import type { TutorRequest, TutorStreamEvent } from "../../shared/protocol";

let failures = 0;
let passes = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passes += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
}
function equal(name: string, actual: unknown, expected: unknown): void {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, same ? undefined : { expected, actual });
}
const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

type FakeCall = { url: string; init: RequestInit | undefined };
const calls: FakeCall[] = [];
function fakeFetch(respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return respond(url, init);
  }) as typeof fetch;
}

/** A text/event-stream body delivered in byte chunks of the given sizes (cycling), with a small delay between. */
function sseResponse(text: string, sizes: number[], signal?: AbortSignal | null): Response {
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted.", "AbortError")));
      let offset = 0;
      let sizeIndex = 0;
      while (offset < bytes.length) {
        await wait(1);
        if (signal?.aborted) return;
        const size = sizes[sizeIndex % sizes.length];
        controller.enqueue(bytes.slice(offset, offset + size));
        offset += size;
        sizeIndex += 1;
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

const request: TutorRequest = { language: "kn", mode: "ask", userText: "GST bill hege maadodu?", history: [], view: "home" };
const event = (body: TutorStreamEvent) => `data: ${JSON.stringify(body)}\n\n`;

async function collect(): Promise<TutorStreamEvent[]> {
  const events: TutorStreamEvent[] = [];
  await streamTutor(request, (received) => events.push(received));
  return events;
}

async function main(): Promise<void> {
  console.log("\n# SSE parser");
  {
    const data: string[] = [];
    const parser = new ServerSentEventParser((received) => data.push(received));
    for (const chunk of ["da", "ta: one\r", "\n\r\n: ping\n", "data: two\ndata: lines\n", "\n", "event: x\nid: 3\ndata:three", "\r"]) parser.push(chunk);
    parser.finish();
    equal("events split across chunks, \\r\\n split, comments, multi-line data, last event without a blank line", data, ["one", "two\nlines", "three"]);
  }

  console.log("\n# streamTutor");
  {
    const reply = "ಮೊದಲು GST ಅರ್ಥ ಮಾಡ್ಕೊಳ್ಳೋಣ. [[canvas:new board flowchart right|GST]] Shop → Customer. ₹1,250.00";
    const pieces = ["ಮೊದಲು GST ", "ಅರ್ಥ ಮಾಡ್ಕೊಳ್ಳೋಣ. [[canv", "as:new board flowchart right|GST]] Shop → ", "Customer. ₹1,250.00"];
    const body = pieces.map((text) => event({ type: "delta", text })).join("") + event({ type: "done", stopReason: "end_turn" });
    fakeFetch((url, init) => sseResponse(body.replace(/\n/g, "\r\n"), [1, 2, 5, 3, 7], init?.signal));
    const events = await collect();
    const deltas = events.filter((received) => received.type === "delta").map((received) => (received.type === "delta" ? received.text : ""));
    equal("deltas arrive whole and in order (bytes split mid-character, \\r\\n line ends)", deltas.join(""), reply);
    equal("…then done", events[events.length - 1], { type: "done", stopReason: "end_turn" });
    const call = calls[calls.length - 1];
    check("POSTs JSON to /api/tutor", call.url === "/api/tutor" && call.init?.method === "POST" && JSON.parse(String(call.init?.body)).userText === request.userText);
  }
  {
    fakeFetch(() => new Response(event({ type: "error", code: "llm_not_configured", message: "Claude key not set" }), { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    equal("keyless server: one llm_not_configured event, nothing else", await collect(), [{ type: "error", code: "llm_not_configured", message: "Claude key not set" }]);
  }
  {
    fakeFetch(() => new Response(JSON.stringify({ error: "llm_not_configured", message: "No key" }), { status: 503, headers: { "Content-Type": "application/json" } }));
    equal("HTTP 503 JSON error becomes an error event", await collect(), [{ type: "error", code: "llm_not_configured", message: "No key" }]);
  }
  {
    fakeFetch(() => new Response("bad", { status: 400 }));
    const events = await collect();
    check("HTTP 400 becomes bad_request", events.length === 1 && events[0].type === "error" && events[0].code === "bad_request", events);
  }
  {
    fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const events = await collect();
    check("a network error becomes one llm_failed event (no throw)", events.length === 1 && events[0].type === "error" && events[0].code === "llm_failed", events);
  }
  {
    fakeFetch((url, init) => sseResponse(event({ type: "delta", text: "Half a repl" }), [4], init?.signal));
    const events = await collect();
    check(
      "a stream that ends without done reports llm_failed after its deltas",
      events.length === 2 && events[0].type === "delta" && events[1].type === "error" && events[1].code === "llm_failed",
      events,
    );
  }
  {
    fakeFetch((url, init) => sseResponse(event({ type: "delta", text: "one" }) + event({ type: "done", stopReason: null }) + event({ type: "delta", text: "late" }), [200], init?.signal));
    equal("nothing is passed on after done", await collect(), [
      { type: "delta", text: "one" },
      { type: "done", stopReason: null },
    ]);
  }
  {
    fakeFetch((url, init) => sseResponse(`data: not json\n\n${event({ type: "delta", text: "ok" })}${event({ type: "done", stopReason: null })}`, [9], init?.signal));
    const original = console.warn;
    console.warn = () => undefined;
    const events = await collect();
    console.warn = original;
    equal("an event that isn't JSON is skipped", events.map((received) => received.type), ["delta", "done"]);
  }
  {
    const controller = new AbortController();
    const long = Array.from({ length: 50 }, (_, index) => event({ type: "delta", text: `part ${index} ` })).join("");
    fakeFetch((url, init) => sseResponse(long, [10], init?.signal));
    const events: TutorStreamEvent[] = [];
    const streaming = streamTutor(request, (received) => {
      events.push(received);
      if (events.length === 3) controller.abort();
    }, controller.signal);
    let threw = false;
    try {
      await streaming;
    } catch {
      threw = true;
    }
    check("abort stops the stream quietly (no throw, no error event)", !threw && events.length >= 3 && events.length < 50 && events.every((received) => received.type === "delta"), events.length);
  }
  {
    fakeFetch((url, init) => sseResponse(event({ type: "delta", text: "a" }) + event({ type: "delta", text: "b" }) + event({ type: "done", stopReason: "end_turn" }), [3], init?.signal));
    const iterated: TutorStreamEvent[] = [];
    for await (const received of streamTutor(request, new AbortController().signal)) iterated.push(received);
    equal("streamTutor(request, signal) is an AsyncIterable of the same events", iterated.map((received) => received.type), ["delta", "delta", "done"]);
  }
  {
    let sawAbort = false;
    const long = Array.from({ length: 50 }, (_, index) => event({ type: "delta", text: `part ${index} ` })).join("");
    fakeFetch((url, init) => {
      init?.signal?.addEventListener("abort", () => {
        sawAbort = true;
      });
      return sseResponse(long, [10], init?.signal);
    });
    let count = 0;
    for await (const received of tutorEventStream(request)) {
      if (received.type === "delta") count += 1;
      if (count === 2) break;
    }
    await wait(5);
    check("leaving the for-await loop early aborts the request", sawAbort && count === 2);
  }

  console.log("\n# keyless fallbacks");
  {
    fakeFetch(() => {
      throw new TypeError("connection refused");
    });
    const config = await fetchConfig();
    check("fetchConfig with the server down: nothing ready, no throw", !config.llm.ready && !config.stt.ready && !config.tts.ready && config.version === "offline", config);
  }
  {
    fakeFetch(() => new Response("oops", { status: 502 }));
    const config = await fetchConfig();
    check("fetchConfig on a proxy error: nothing ready", !config.llm.ready && !config.stt.ready && !config.tts.ready);
  }
  {
    fakeFetch(() =>
      Response.json({
        llm: { ready: true, provider: "anthropic", model: "claude-x", message: "ok" },
        stt: { ready: false, provider: null, message: "Sarvam key not set" },
        tts: { ready: true, provider: "sarvam", message: "ok" },
        version: "0.1.0",
      }),
    );
    const config = await fetchConfig();
    check("fetchConfig passes a real config through", config.llm.ready && config.tts.provider === "sarvam" && !config.stt.ready && config.stt.message === "Sarvam key not set" && config.version === "0.1.0", config);
  }
  {
    fakeFetch(() => Response.json({ error: "tts_not_configured", message: "No key" }, { status: 503 }));
    check("synthesizeSpeech on 503 → null", (await synthesizeSpeech("ಸರಿ", "kn")) === null);
    fakeFetch(() => new Response(new Uint8Array([82, 73, 70, 70, 1, 2, 3]), { status: 200, headers: { "Content-Type": "audio/wav" } }));
    const audio = await synthesizeSpeech("ಸರಿ", "kn");
    check("synthesizeSpeech returns the audio blob", audio !== null && audio.size === 7 && audio.type === "audio/wav");
    const ttsCall = calls[calls.length - 1];
    equal("…sending { text, language } to /api/tts", { url: ttsCall.url, body: JSON.parse(String(ttsCall.init?.body)) }, { url: "/api/tts", body: { text: "ಸರಿ", language: "kn" } });
    fakeFetch(() => {
      throw new TypeError("down");
    });
    check("synthesizeSpeech with the server down → null", (await synthesizeSpeech("hi", "en")) === null);
  }
  {
    const wav = new Blob([new Uint8Array(44)], { type: "audio/wav" });
    fakeFetch(() => Response.json({ error: "stt_not_configured", message: "No key" }, { status: 503 }));
    equal("transcribeAudio on 503 → { error }", await transcribeAudio(wav, "kn"), { error: "stt_not_configured" });
    fakeFetch(() => Response.json({ text: "GST bill hege maadodu", language: "kn", provider: "sarvam", durationMs: 1200 }));
    equal("transcribeAudio returns the transcript", await transcribeAudio(wav, "kn"), { text: "GST bill hege maadodu", language: "kn", provider: "sarvam", durationMs: 1200 });
    const sttCall = calls[calls.length - 1];
    check("…POSTing the WAV to /api/stt?lang=kn", sttCall.url === "/api/stt?lang=kn" && (sttCall.init?.headers as Record<string, string>)["Content-Type"] === "audio/wav" && sttCall.init?.body === wav);
    fakeFetch(() => {
      throw new TypeError("down");
    });
    equal("transcribeAudio with the server down → { error: network }", await transcribeAudio(wav, "auto"), { error: "network" });
  }
  {
    fakeFetch(() => new Response("{}", { status: 404 }));
    let message = "";
    try {
      await fetchPack("nope");
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    check("fetchPack on 404 throws a readable error", message.includes("not found"), message);
  }
}

main()
  .catch((error: unknown) => {
    failures += 1;
    console.error("check crashed", error);
  })
  .finally(() => {
    console.log(`\n${passes} passed, ${failures} failed`);
    process.exit(failures === 0 ? 0 : 1);
  });
