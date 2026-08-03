type ResponsesApiResponse = {
  output_text?: string;
  output?: Array<{
    content?: Array<{
      text?: string;
    }>;
  }>;
  error?: {
    message?: string;
  };
};

function env(name: string, fallback?: string) {
  return process.env[name]?.trim() || fallback;
}

export function hasOpenAiConfig() {
  return Boolean(env("OPENAI_API_KEY") ?? env("ONEAPI_API_KEY"));
}

export function openAiModel() {
  return env("OPENAI_MODEL", "gpt-5.5-coding-plan") as string;
}

function outputText(payload: ResponsesApiResponse) {
  if (payload.output_text) return payload.output_text;
  return (
    payload.output
      ?.flatMap((item) => item.content ?? [])
      .map((content) => content.text)
      .filter(Boolean)
      .join("\n") ?? ""
  );
}

export function parseStructuredJsonText<T>(text: string): T {
  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  if (start < 0) return JSON.parse(cleaned) as T;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < cleaned.length; index += 1) {
    const character = cleaned[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }
    if (character === '"') {
      inString = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(cleaned.slice(start, index + 1)) as T;
    }
  }

  return JSON.parse(cleaned.slice(start)) as T;
}

export async function generateStructuredJson<T>(params: {
  system: string;
  user: unknown;
  schemaName: string;
  schema: Record<string, unknown>;
  timeoutMs?: number;
  reasoningEffort?: "minimal" | "low" | "medium" | "high" | "xhigh";
}): Promise<T> {
  const apiKey = env("OPENAI_API_KEY") ?? env("ONEAPI_API_KEY");
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured");
  const baseUrl = env("OPENAI_BASE_URL", "https://oneapi-comate.baidu-int.com/v1")?.replace(/\/$/, "");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 120_000);

  try {
    const response = await fetch(`${baseUrl}/responses`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: openAiModel(),
        store: env("OPENAI_DISABLE_RESPONSE_STORAGE", "true") === "false",
        reasoning: { effort: params.reasoningEffort ?? env("OPENAI_REASONING_EFFORT", "xhigh") },
        input: [
          { role: "system", content: [{ type: "input_text", text: params.system }] },
          { role: "user", content: [{ type: "input_text", text: JSON.stringify(params.user) }] },
        ],
        text: {
          format: {
            type: "json_schema",
            name: params.schemaName,
            strict: true,
            schema: params.schema,
          },
        },
      }),
    });
    const payload = (await response.json()) as ResponsesApiResponse;
    if (!response.ok) throw new Error(payload.error?.message ?? `LLM request failed: ${response.status}`);
    return parseStructuredJsonText<T>(outputText(payload));
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`LLM request timed out after ${(params.timeoutMs ?? 120_000) / 1000} seconds`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
