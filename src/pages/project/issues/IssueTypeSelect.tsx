import React from 'react';
import { Select } from '../../../components/ui';
import { ISSUE_TYPES, type IssueType } from '../../../../shared/issueTypes';

export function IssueTypeSelect({ id, value, onChange }: {
  id: string; value: IssueType; onChange: (value: IssueType) => void;
}) {
  return (
    <Select id={id} value={value} onChange={e => onChange(e.target.value as IssueType)}>
      {Object.entries(ISSUE_TYPES).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </Select>
  );
}
