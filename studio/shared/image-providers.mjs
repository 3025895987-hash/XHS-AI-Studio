// Public labels and limits only. The server resolves credentials when a request is made.
export const imageProviders = /** @type {const} */ ({
  codex: { label: 'Codex', limit: 9 },
  minimax: { label: 'MiniMax H3 Image', limit: 9, service: 'MiniMax', key: 'MINIMAX_API_KEY' },
  seedream: { label: 'Seedream 5.5', limit: 1, service: '火山方舟', key: 'ARK_API_KEY' },
  openai: { label: 'GPT Image', limit: 1, service: 'OpenAI', key: 'OPENAI_API_KEY' },
});
