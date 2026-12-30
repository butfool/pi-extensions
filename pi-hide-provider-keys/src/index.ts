// Keep the direct OpenAI and MiniMax API providers unavailable in Pi without
// changing OPENAI_API_KEY or MINIMAX_*_API_KEY for the parent shell or other applications.
delete process.env.OPENAI_API_KEY;
delete process.env.MINIMAX_API_KEY;
delete process.env.MINIMAX_CN_API_KEY;

export default function hideProviderKeys(): void {}
