import "dotenv/config";
import OpenAI from "openai";

if (!process.env.OPENAI_API_KEY) {
  console.error("OPENAI_API_KEY is missing. Add it to .env in the project root.");
  process.exitCode = 1;
} else {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 20_000, maxRetries: 1 });
  try {
    const response = await client.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-6-luna",
      reasoning: { effort: (process.env.OPENAI_REASONING_EFFORT || "low") as "low" | "medium" | "high" },
      input: "Reply with the single word: connected",
      max_output_tokens: 24,
      store: false,
    });
    console.log(`API connection succeeded with ${process.env.OPENAI_MODEL || "gpt-6-luna"}: ${response.output_text.trim()}`);
    console.log(`Usage: ${response.usage?.input_tokens ?? 0} input, ${response.usage?.output_tokens ?? 0} output tokens.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed.";
    console.error(`API check failed: ${message}`);
    process.exitCode = 1;
  }
}
