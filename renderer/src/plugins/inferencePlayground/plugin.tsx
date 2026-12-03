import { FlaskConical } from 'lucide-react';
import { INFERENCE_PLAYGROUND_WINDOW_ID } from '../../../../src/api/inferencePlayground';
import { registerPlugin } from '../registry';
import { InferencePlaygroundPanel } from './InferencePlaygroundPanel';

export const inferencePlaygroundPlugin = registerPlugin({
  id: INFERENCE_PLAYGROUND_WINDOW_ID,
  name: 'Inference Playground',
  version: '1.0.0',
  description: 'Test direct prompts against configured local models',
  toolWindows: [{
    id: INFERENCE_PLAYGROUND_WINDOW_ID,
    title: 'Inference Playground',
    description: 'Test a direct prompt in the Inference Playground',
    icon: FlaskConical,
    anchor: 'bottom',
    defaultSize: 440,
    floatSize: { width: 920, height: 610 },
    render: () => <InferencePlaygroundPanel />,
  }],
});
