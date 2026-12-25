import { lazy } from 'react';
import { Eye } from 'lucide-react';
import type { LayoutDesign } from '../print-editor/layout-design';
import { templateOf } from '../../utils/tshirt-template';
import { SHEET_MM, parseEyesState } from './eyes-state';

export const EYES_DESIGN: LayoutDesign = {
  kind: 'eyes',
  name: 'Глаза',
  Icon: Eye,
  isOrdered: (item) => templateOf(item) === 'eyes',
  title: (layout) => {
    const state = parseEyesState(layout.state, 'white');
    const title = [state.name.text, state.date.text]
      .map((text) => text.trim())
      .filter(Boolean)
      .join(' · ');
    return title || 'Без имени и даты';
  },
  needs: (layout) => {
    const state = parseEyesState(layout?.state, 'white');
    return [
      { label: 'Фото глаз', done: Boolean(layout?.photoFile) },
      { label: 'Фраза', done: Boolean(state.phrase.text.trim()) },
      { label: 'Имя', done: Boolean(state.name.text.trim()) },
      { label: 'Дата', done: Boolean(state.date.text.trim()) },
    ];
  },
  side: 'BACK',
  sheet: SHEET_MM,
  // Редактор тянет за собой разбор шрифтов и сборку PDF — грузим по нажатию.
  Editor: lazy(() =>
    import('./EyesEditor').then((m) => ({ default: m.EyesEditor })),
  ),
};
