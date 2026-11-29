import React from 'react';
import { ApplicationStatus } from '../../types';
import { getStatusMeta, isReturnedForSignedReupload } from '../../utils/statusHelpers';

interface StatusBadgeProps {
  status: ApplicationStatus;
  dossier?: any;
  showDot?: boolean;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  dossier,
  showDot = true,
  className = '',
}) => {
  const returnedForReupload = isReturnedForSignedReupload(dossier);
  const meta = returnedForReupload
    ? {
        label: 'Trả về tải lại minh chứng',
        badgeClass:
          'text-rose-700 bg-rose-50 border border-rose-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
        dotClass: 'bg-rose-600 animate-pulse',
      }
    : getStatusMeta(status);

  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap ${meta.badgeClass} ${className}`}
    >
      {showDot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`}
          aria-hidden="true"
        />
      )}
      <span>{meta.label}</span>
    </span>
  );
};
