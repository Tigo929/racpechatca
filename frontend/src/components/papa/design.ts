import { lazy } from 'react';
import { Images } from 'lucide-react';
import type { LayoutDesign } from '../print-editor/layout-design';
import { sheetMm } from '../print-editor/render';
import { SHEET, WORD_LABEL } from './papa-letters';
import {
  LETTER_COUNT,
  filled,
  isPapaArticle,
  parsePapaState,
} from './papa-state';

export const PAPA_DESIGN: LayoutDesign = {
  kind: 'papa',
  name: 'Папа',
  Icon: Images,
  isOrdered: (item) => isPapaArticle(item.marketplaceArticle),
  describe: (layout) => {
    const state = parsePapaState(layout.state, 'ru');
    const count = filled(state);
    return {
      title: WORD_LABEL[state.word],
      lack: count < LETTER_COUNT ? `фото ${count} из ${LETTER_COUNT}` : null,
    };
  },
  side: 'FRONT',
  sheet: sheetMm(SHEET),
  Editor: lazy(() =>
    import('./PapaEditor').then((m) => ({ default: m.PapaEditor })),
  ),
};
