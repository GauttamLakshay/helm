import React from 'react';
import { ShieldAlert } from 'lucide-react';
import type { ApprovalRequest } from '@shared/types';

interface ApprovalModalProps {
  approvals: ApprovalRequest[];
  onResolve: (id: string, decision: 'approved' | 'denied') => Promise<void>;
}

export const ApprovalModal: React.FC<ApprovalModalProps> = ({ approvals, onResolve }) => {
  const pending = approvals.filter((a) => a.status === 'pending');
  if (pending.length === 0) return null;
  const req = pending[0];

  return (
    <div className="approval-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <ShieldAlert size={15} color="#e5a93c" />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 500, fontSize: 12.5, color: '#f3d38f' }}>
            Approval required ({req.riskLevel}): {req.title}
          </div>
          <div className="mono" style={{ fontSize: 11, color: '#d4b36a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {req.commandOrPath}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="btn btn-sm btn-danger" onClick={() => onResolve(req.id, 'denied')}>
          Deny
        </button>
        <button className="btn btn-sm btn-primary" onClick={() => onResolve(req.id, 'approved')}>
          Approve once
        </button>
      </div>
    </div>
  );
};
