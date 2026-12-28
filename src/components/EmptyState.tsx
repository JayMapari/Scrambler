import type { LucideIcon } from "lucide-react";
import { ActionButton } from "./ActionButton";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: { label: string; onClick: () => void };
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="grid min-h-48 place-items-center rounded-lg border border-dashed border-line bg-page/60 p-6 text-center" role="status">
      <div>
        <Icon size={22} className="mx-auto mb-2 text-ink-secondary" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink-primary">{title}</p>
        <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{description}</p>
        {action && (
          <ActionButton variant="secondary" onClick={action.onClick} className="mt-4">
            {action.label}
          </ActionButton>
        )}
      </div>
    </div>
  );
}
