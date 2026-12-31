import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
  widgetTitle?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class WidgetErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Widget render failure:', this.props.widgetTitle, error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center p-4 text-center gap-2">
          <AlertTriangle className="w-5 h-5 text-rose-500" />
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            Could not render widget
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[220px] truncate">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              this.setState({ hasError: false, message: '' });
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/25"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
