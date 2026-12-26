// Centralized, provider-independent tool registry for SmartTabs AI (Phase 4.5C).
// Security invariants:
// - Explicit allowlist ONLY (unknown tool names rejected).
// - Strict JSON-compatible input validation before execution.
// - Never executes model-generated JS or exposes raw chrome.storage APIs.
// - Timeout + output size cap + per-turn call cap (prevents runaway loops).
// - Write & delete operations ALWAYS require explicit user approval.
// - Permanently forbids Spotify and credential/secret tools.

export const DEFAULT_TOOL_TIMEOUT_MS = 5_000;
export const MAX_TOOL_RESULT_CHARS = 8_000;
export const MAX_TOOL_CALLS_PER_TURN = 4;

const FORBIDDEN_TOOL_RE = /(spotify|oauth|client_?secret|api_?key|session|token|password|cookie|debugger|click|type|fill|submit|eval|exec|script|storage_raw)/i;

// Exact narrowly scoped Phase 4.5D browser action tools permitted past FORBIDDEN_TOOL_RE.
// Arbitrary names such as dom_click, dom_type, form_fill, form_submit, page_submit remain HARD-BLOCKED.
const TRUSTED_BROWSER_ACTION_ALLOWLIST = new Set([
  'page_inspect',
  'page_scroll',
  'page_click',
  'page_type_text',
  'page_fill_form',
  'page_select_option',
  'browser_open_url',
]);

export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

/**
 * Lightweight strict validator for our JSON-compatible tool input schemas.
 */
export function validateToolArgs(schema, rawArgs) {
  if (!schema || schema.type !== 'object') return { ok: true, value: {} };
  if (rawArgs === undefined || rawArgs === null) rawArgs = {};
  if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const props = schema.properties || {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  const out = {};

  for (const reqKey of required) {
    if (!Object.hasOwn(rawArgs, reqKey) || rawArgs[reqKey] === undefined || rawArgs[reqKey] === null || rawArgs[reqKey] === '') {
      return { ok: false, error: `Missing required argument: ${reqKey}.` };
    }
  }

  for (const [key, val] of Object.entries(rawArgs)) {
    if (!Object.hasOwn(props, key)) {
      return { ok: false, error: `Unexpected argument: ${key}.` };
    }
    const spec = props[key];
    if (val === undefined || val === null) continue;
    if (spec.type === 'string') {
      if (typeof val !== 'string') return { ok: false, error: `Argument "${key}" must be a string.` };
      const s = val.trim();
      if (spec.minLength && s.length < spec.minLength) return { ok: false, error: `Argument "${key}" is too short.` };
      if (spec.maxLength && s.length > spec.maxLength) return { ok: false, error: `Argument "${key}" exceeds max length ${spec.maxLength}.` };
      if (Array.isArray(spec.enum) && !spec.enum.includes(s)) return { ok: false, error: `Argument "${key}" must be one of: ${spec.enum.join(', ')}.` };
      if (spec.pattern && !(new RegExp(spec.pattern).test(s))) return { ok: false, error: `Argument "${key}" has invalid format.` };
      out[key] = s;
    } else if (spec.type === 'boolean') {
      if (typeof val !== 'boolean') return { ok: false, error: `Argument "${key}" must be a boolean.` };
      out[key] = val;
    } else if (spec.type === 'number' || spec.type === 'integer') {
      if (typeof val !== 'number' || !Number.isFinite(val)) return { ok: false, error: `Argument "${key}" must be a finite number.` };
      if (spec.type === 'integer' && !Number.isInteger(val)) return { ok: false, error: `Argument "${key}" must be an integer.` };
      if (spec.min !== undefined && val < spec.min) return { ok: false, error: `Argument "${key}" must be >= ${spec.min}.` };
      if (spec.max !== undefined && val > spec.max) return { ok: false, error: `Argument "${key}" must be <= ${spec.max}.` };
      out[key] = val;
    } else if (spec.type === 'array') {
      if (!Array.isArray(val)) return { ok: false, error: `Argument "${key}" must be an array.` };
      if (spec.minItems !== undefined && val.length < spec.minItems) return { ok: false, error: `Argument "${key}" requires at least ${spec.minItems} item(s).` };
      if (spec.maxItems !== undefined && val.length > spec.maxItems) return { ok: false, error: `Argument "${key}" exceeds max items ${spec.maxItems}.` };
      const items = [];
      for (let i = 0; i < val.length; i++) {
        const res = validateToolArgs(spec.items, val[i]);
        if (!res.ok) return { ok: false, error: `Argument "${key}[${i}]": ${res.error}` };
        items.push(res.value);
      }
      out[key] = items;
    } else {
      return { ok: false, error: `Unsupported schema type for "${key}".` };
    }
  }
  return { ok: true, value: out };
}

function capResult(data) {
  const json = JSON.stringify(data);
  if (json.length <= MAX_TOOL_RESULT_CHARS) return { value: data, truncated: false };
  return {
    value: { truncated: true, preview: json.slice(0, MAX_TOOL_RESULT_CHARS - 80) + '…' },
    truncated: true,
  };
}

export function createToolRegistry() {
  const tools = new Map();

  return {
    register(def) {
      if (!def || typeof def.name !== 'string' || !/^[a-z][a-z0-9_]{1,48}$/.test(def.name)) {
        throw new ToolError('INVALID_TOOL', 'Tool name must match /^[a-z][a-z0-9_]{1,48}$/.');
      }
      if (FORBIDDEN_TOOL_RE.test(def.name) && !TRUSTED_BROWSER_ACTION_ALLOWLIST.has(def.name)) {
        throw new ToolError('FORBIDDEN_TOOL', `Tool name "${def.name}" is forbidden by security policy.`);
      }
      if (typeof def.execute !== 'function') {
        throw new ToolError('INVALID_TOOL', `Tool "${def.name}" requires an execute function.`);
      }
      const mode = def.mode === 'write' || def.mode === 'delete' ? def.mode : 'read';
      const requiresConfirmation = mode !== 'read' ? true : Boolean(def.requiresConfirmation);
      tools.set(def.name, {
        name: def.name,
        description: String(def.description || '').slice(0, 300),
        inputSchema: def.inputSchema || { type: 'object', properties: {} },
        permissions: Array.isArray(def.permissions) ? [...def.permissions] : [],
        mode,
        requiresConfirmation,
        timeoutMs: Number.isFinite(def.timeoutMs) ? Math.min(15_000, Math.max(100, def.timeoutMs)) : DEFAULT_TOOL_TIMEOUT_MS,
        summarize: typeof def.summarize === 'function' ? def.summarize : (args) => `${def.name}(${JSON.stringify(args)})`,
        preflight: typeof def.preflight === 'function' ? def.preflight : null,
        execute: def.execute,
      });
    },

    has: (name) => tools.has(String(name || '')),
    get: (name) => tools.get(String(name || '')) || null,
    list: () => [...tools.values()].map(({ execute: _e, summarize: _s, ...meta }) => meta),

    /** Export provider-neutral OpenAI-compatible function tool definitions. */
    toModelSchemas() {
      return [...tools.values()].map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));
    },

    /**
     * Validate, authorize, time-bound, and execute a single allowlisted tool call.
     */
    async invoke(name, rawArgs, { approved = false, approvalToken = '', context = {}, checkPermissions = async () => true } = {}) {
      const tool = tools.get(String(name || ''));
      if (!tool) {
        return { ok: false, tool: String(name || ''), error: { code: 'UNKNOWN_TOOL', message: `Tool "${name}" is not in the allowlist.` } };
      }

      const check = validateToolArgs(tool.inputSchema, rawArgs);
      if (!check.ok) {
        return { ok: false, tool: tool.name, error: { code: 'INVALID_ARGS', message: check.error } };
      }

      if (tool.permissions.length > 0) {
        const permOk = await checkPermissions(tool.permissions);
        if (!permOk) {
          return { ok: false, tool: tool.name, error: { code: 'PERMISSION_DENIED', message: `Required permission not granted for "${tool.name}".` } };
        }
      }

      if (typeof tool.preflight === 'function') {
        const pf = await tool.preflight(check.value, context);
        if (pf && pf.blocked) {
          return {
            ok: false,
            tool: tool.name,
            mode: tool.mode,
            riskCategory: pf.riskCategory || 'PROHIBITED',
            error: pf.error || { code: 'PROHIBITED_ACTION', message: `Action "${tool.name}" is blocked by security policy.` },
          };
        }
        if (pf && pf.needsConfirmation && !approved) {
          return {
            ok: false,
            tool: tool.name,
            needsConfirmation: true,
            mode: pf.mode || tool.mode,
            riskCategory: pf.riskCategory || 'MODERATE',
            summary: pf.summary || tool.summarize(check.value),
            args: check.value,
            preview: pf.preview || null,
            approvalContext: pf.approvalContext || null,
            error: { code: 'CONFIRMATION_REQUIRED', message: `User approval required before executing "${tool.name}".` },
          };
        }
      }

      if (tool.requiresConfirmation && !approved) {
        return {
          ok: false,
          tool: tool.name,
          needsConfirmation: true,
          mode: tool.mode,
          summary: tool.summarize(check.value),
          args: check.value,
          error: { code: 'CONFIRMATION_REQUIRED', message: `User approval required before executing "${tool.name}".` },
        };
      }

      let timer;
      try {
        const race = new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new ToolError('TIMEOUT', `Tool "${tool.name}" timed out after ${tool.timeoutMs}ms.`)), tool.timeoutMs);
        });
        const rawOut = await Promise.race([
          Promise.resolve().then(() => tool.execute(check.value, { ...context, approved, approvalToken })),
          race,
        ]);
        const capped = capResult(rawOut);
        return {
          ok: true,
          tool: tool.name,
          mode: tool.mode,
          summary: tool.summarize(check.value),
          data: capped.value,
          truncated: capped.truncated,
        };
      } catch (err) {
        const code = err instanceof ToolError
          ? err.code
          : (typeof err?.code === 'string' && /^[A-Z0-9_]{2,48}$/.test(err.code) ? err.code : 'EXECUTION_ERROR');
        const message = String(err?.message || 'Tool execution failed.').slice(0, 240);
        return { ok: false, tool: tool.name, error: { code, message } };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
