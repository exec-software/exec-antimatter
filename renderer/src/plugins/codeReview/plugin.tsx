import { FileCheck2 } from 'lucide-react';
import { registerPlugin } from '../registry';
import { CodeReviewPanel } from './CodeReviewPanel';
import { CODE_REVIEW_SELECTION_EVENT } from './selection';

const reviewWindow = 'code-review.workspace';

export const codeReviewPlugin = registerPlugin({
  id: 'antimatter.code-review',
  name: 'Code Review',
  version: '1.0.0',
  description: 'Shared code snapshots, findings, and conversations with your agent.',
  activate(host) {
    const revealSelection = () => host.getContext().openToolWindow(reviewWindow);
    window.addEventListener(CODE_REVIEW_SELECTION_EVENT, revealSelection);
    return () => window.removeEventListener(CODE_REVIEW_SELECTION_EVENT, revealSelection);
  },
  toolWindows: [{
    id: reviewWindow,
    title: 'Code Review',
    icon: FileCheck2,
    anchor: 'right',
    description: 'Review code together, discuss findings, and verify fixes',
    defaultSize: 480,
    floatSize: { width: 1000, height: 720 },
    render: () => <CodeReviewPanel />,
  }],
});
