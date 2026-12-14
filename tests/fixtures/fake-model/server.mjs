// Plays the model for a real agent CLI, so that tests use no quota: asks for every command in
// FAKE_MODEL_STEPS, then answers with everything the CLI sent back. Runs inside the agent container and
// starts the CLI given as arguments. Speaks just enough of both streaming APIs.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const steps = JSON.parse(process.env.FAKE_MODEL_STEPS);
const usage = { input_tokens: 1, output_tokens: 1 };

function anthropic(body, send) {
  const results = body.messages.flatMap((m) =>
    Array.isArray(m.content) ? m.content.filter((c) => c.type === 'tool_result') : [],
  );
  const step = body.tools?.length ? steps[results.length] : undefined;
  const block = step
    ? { type: 'tool_use', id: `toolu_${results.length}`, name: step.tool, input: {} }
    : { type: 'text', text: '' };
  const delta = step
    ? { type: 'input_json_delta', partial_json: JSON.stringify(step.input) }
    : { type: 'text_delta', text: `RESULTS ${JSON.stringify(results.map((r) => r.content))}` };
  const message = { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [] };
  send('message_start', { message: { ...message, stop_reason: null, stop_sequence: null, usage } });
  send('content_block_start', { index: 0, content_block: block });
  send('content_block_delta', { index: 0, delta });
  send('content_block_stop', { index: 0 });
  send('message_delta', {
    delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 1 },
  });
  send('message_stop', {});
}

function openai(body, send) {
  const results = body.input.filter((i) => /^(function|custom_tool)_call_output$/.test(i.type));
  const step = steps[results.length];
  const n = results.length;
  // Newer models get one tool that runs JavaScript, which starts commands; older ones a shell tool.
  const functions = (body.tools ?? []).some((t) => t.name === 'exec_command');
  const cmd = JSON.stringify({ cmd: step?.input.command });
  const item = !step
    ? {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        content: [{ type: 'output_text', text: `RESULTS ${JSON.stringify(results.map((r) => r.output))}` }],
      }
    : functions
      ? { type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: 'exec_command', arguments: cmd }
      : {
          type: 'custom_tool_call',
          id: `ctc_${n}`,
          call_id: `call_${n}`,
          name: 'exec',
          input: `text(await tools.exec_command(${cmd}))`,
        };
  send('response.created', { response: { id: 'resp_1' } });
  send('response.output_item.done', { output_index: 0, item });
  send('response.completed', {
    response: { id: 'resp_1', usage: { ...usage, total_tokens: 2 } },
  });
}

const server = createServer((req, res) => {
  let text = '';
  req.on('data', (d) => (text += d));
  req.on('end', () => {
    const play = /\/messages(\?|$)/.test(req.url) ? anthropic : /\/responses$/.test(req.url) ? openai : null;
    if (!play || req.method !== 'POST') {
      // 426: no websocket here, use plain requests
      res.writeHead(req.headers.upgrade ? 426 : 404, { 'content-type': 'application/json' });
      return res.end('{}');
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    play(JSON.parse(text), (type, data) =>
      res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`),
    );
    res.end();
  });
});
server.listen(8099, '127.0.0.1', () => {
  const [command, ...args] = process.argv.slice(1); // started with node -e
  const env = { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
  delete env.FAKE_MODEL_STEPS;
  spawn(command, args, { stdio: 'inherit', env }).on('exit', (code) => process.exit(code ?? 1));
});
