import { Component, type ErrorInfo, type ReactNode } from 'react';
import { describeThrown, reportRendererError } from '../lib/reportRendererError';

interface Props {
  label: string;
  resetKey?: unknown;
  children: ReactNode;
}

interface State {
  failed: boolean;
  resetKey: unknown;
}

export class PluginContributionBoundary extends Component<Props, State> {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromProps({ resetKey }: Props, state: State): State | null {
    return Object.is(resetKey, state.resetKey) ? null : { failed: false, resetKey };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, { componentStack }: ErrorInfo) {
    const { message, stack } = describeThrown(error);
    reportRendererError({
      source: 'boundary',
      message: `${this.props.label}: ${message}`,
      stack,
      componentStack: componentStack ?? undefined,
    });
  }

  render() {
    if (this.state.failed) {
      return <span role="alert" className="px-2 py-1 text-xs text-danger">{this.props.label} could not load.</span>;
    }
    return this.props.children;
  }
}
