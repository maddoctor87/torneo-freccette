export const MATCH_STATES = {
  CREATA: 'creata',
  POSTATA_IN_ATTESA: 'postata_in_attesa',
  POSTATA_AVVIABILE: 'postata_avviabile',
  SORTEGGIO: 'sorteggio',
  IN_CORSO: 'in_corso',
  CONCLUSA: 'conclusa',
};

export const getAllValidStates = () => Object.values(MATCH_STATES);

