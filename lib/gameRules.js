export const DEFAULT_GAME_TYPE = '501';
export const DEFAULT_FINISH_RULE = 'single-out';
export const DEFAULT_IN_RULE = 'any-in';
export const DEFAULT_START_RULE = 'random';
export const DEFAULT_PLAY_MODE = 'online';

export const normalizeGameType = (gameType, fallback = DEFAULT_GAME_TYPE) => {
  const normalized = String(gameType ?? '').trim();
  return normalized ? normalized : fallback;
};

export const getGameTypeNumber = (gameType) => {
  const parsed = parseInt(gameType, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

export const getDefaultInRule = (gameType) => (
  getGameTypeNumber(gameType) === 301 ? 'double-in' : DEFAULT_IN_RULE
);

export const resolveInRule = (gameType, inRule) => (
  inRule || getDefaultInRule(gameType)
);

export const resolveFinishRule = (finishRule) => (
  finishRule || DEFAULT_FINISH_RULE
);

export const resolveStartRule = (startRule) => (
  startRule || DEFAULT_START_RULE
);

export const resolvePlayMode = (playMode) => (
  playMode === 'local' ? 'local' : DEFAULT_PLAY_MODE
);

export const getStartScore = (gameType, fallback = 501) => {
  const parsed = getGameTypeNumber(gameType);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const formatInRuleLabel = (inRule) => (
  inRule === 'double-in' ? 'Double In' : 'Any In'
);

export const formatFinishRuleLabel = (finishRule) => (
  finishRule === 'double-out' ? 'Double Out' : 'Single Out'
);
