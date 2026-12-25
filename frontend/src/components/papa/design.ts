import { lazy } from 'react';
import { Images } from 'lucide-react';
import type { LayoutDesign } from '../print-editor/layout-design';
import { sheetMm } from '../print-editor/render';
import { SHEET, WORD_LABEL } from './papa-letters';
import { isPapaArticle } from '../../utils/tshirt-template';
import { LETTER_COUNT, parsePapaState } from './papa-state';

export const PAPA_DESIGN: LayoutDesign = {
  kind: 'papa',
  name: 'Папа',
  Icon: Images,
  isOrdered: (item) =>
    item.template
      ? item.template.startsWith('papa')
      : isPapaArticle(item.marketplaceArticle),
  title: (layout) => WORD_LABEL[parsePapaState(layout.state, 'ru').word],
  needs: (layout) => {
    const { letters } = parsePapaState(layout?.state, 'ru');
    return Array.from({ length: LETTER_COUNT }, (_, i) => ({
      label: `Фото ${i + 1}`,
      done: Boolean(letters[i]),
    }));
  },
  side: 'FRONT',
  sheet: sheetMm(SHEET),
  Editor: lazy(() =>
    import('./PapaEditor').then((m) => ({ default: m.PapaEditor })),
  ),
};
