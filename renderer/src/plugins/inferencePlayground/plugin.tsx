import { FlaskConical, Settings2 } from 'lucide-react';
import { INFERENCE_PLAYGROUND_WINDOW_ID } from '../../../../src/api/inferencePlayground';
import { registerPlugin } from '../registry';
import { InferencePlaygroundPanel } from './InferencePlaygroundPanel';
import { InferencePlaygroundSettings, PLAYGROUND_SETTINGS_ID } from './settings';

const openPlayground = 'inference-playground.open';
const openPlaygroundSettings = 'inference-playground.settings';

export const inferencePlaygroundPlugin = registerPlugin({
  id: INFERENCE_PLAYGROUND_WINDOW_ID,
  name: 'Inference Playground',
  version: '1.0.0',
  description: 'Test direct prompts against configured local models',
  actions: [
    {
      id: openPlayground,
      title: 'Inference Playground',
      description: 'Test a direct prompt against a configured local model',
      icon: FlaskConical,
      run: ({ openToolWindow }) => openToolWindow(INFERENCE_PLAYGROUND_WINDOW_ID),
    },
    {
      id: openPlaygroundSettings,
      title: 'Inference Playground Settings',
      icon: Settings2,
      run: ({ openPluginSettings }) => openPluginSettings(PLAYGROUND_SETTINGS_ID),
    },
  ],
  menus: [{ id: 'developer', title: 'Developer', order: 20, actions: [openPlayground, openPlaygroundSettings] }],
  toolbars: [{
    id: 'inference-playground.developer',
    title: 'Inference Playground',
    location: 'developer',
    actions: [openPlayground],
  }],
  settings: [{
    id: PLAYGROUND_SETTINGS_ID,
    title: 'Inference Playground',
    description: 'Set the output limit used by default for test runs.',
    render: InferencePlaygroundSettings,
  }],
  toolWindows: [{
    id: INFERENCE_PLAYGROUND_WINDOW_ID,
    title: 'Inference Playground',
    description: 'Test a direct prompt in the Inference Playground',
    icon: FlaskConical,
    anchor: 'bottom',
    launcher: 'menu',
    defaultSize: 440,
    floatSize: { width: 920, height: 610 },
    render: () => <InferencePlaygroundPanel />,
  }],
});
