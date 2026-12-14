import type { FocusEvent, Session, Student } from '../../shared/types';
import { formatClockTime, formatDuration } from './format';

function csvEscape(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function describeEvent(event: FocusEvent): string {
  const time = formatClockTime(event.timestamp);
  switch (event.type) {
    case 'tab_out':
      return event.durationSeconds != null
        ? `${time} — Tabbed out for ${event.durationSeconds} second${event.durationSeconds === 1 ? '' : 's'}`
        : `${time} — Tabbed out (currently away)`;
    case 'tab_return':
      return event.durationSeconds != null
        ? `${time} — Returned to session after ${event.durationSeconds}s away`
        : `${time} — Returned to session`;
    case 'fullscreen_exit':
      return `${time} — Exited fullscreen`;
    case 'disconnected':
      return `${time} — Disconnected from session`;
  }
}

export function exportSessionCsv(session: Session, students: Student[], events: FocusEvent[]) {
  const headers = [
    'Session Code',
    'Target URL',
    'Student Name',
    'Final Status',
    'Tab-Out Violations',
    'Fullscreen Exits',
    'Total Time Away (Seconds)',
    'Total Time Away (Formatted)',
    'Joined At',
    'Event Log',
  ];

  const rows = students.map((student) => {
    const studentEvents = events
      .filter((e) => e.studentId === student.id && e.type !== 'tab_return')
      .sort((a, b) => a.timestamp - b.timestamp)
      .map(describeEvent)
      .join(' | ');

    const displayStatus =
      student.status === 'disconnected'
        ? 'Disconnected'
        : student.status === 'away'
        ? 'Away'
        : student.tabOutCount > 0 || student.fullscreenExitCount > 0
        ? 'Flagged'
        : 'Active';

    return [
      session.code,
      session.targetUrl,
      student.name,
      displayStatus,
      student.tabOutCount,
      student.fullscreenExitCount,
      student.totalAwaySeconds,
      formatDuration(student.totalAwaySeconds),
      new Date(student.joinedAt).toISOString(),
      studentEvents || 'No violations recorded',
    ];
  });

  const csvContent = [headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `focusguard-session-${session.code}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
