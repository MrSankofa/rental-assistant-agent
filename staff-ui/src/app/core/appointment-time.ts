export function detroitAppointmentTime(
  date: string,
  time: string
): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !/^\d{2}:\d{2}$/.test(time)) {
    throw Error('Choose a valid appointment date and time.');
  }

  const desired = date + 'T' + time;
  const base = Date.parse(desired + ':00Z');

  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Detroit',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });

  const matches: Date[] = [];

  for (const hours of [4, 5]) {
    const candidate = new Date(base + hours * 3600000);

    if (Number.isNaN(candidate.getTime())) continue;

    const parts = Object.fromEntries(
      format.formatToParts(candidate)
        .map(part => [part.type, part.value])
    );

    const local =
      parts['year'] + '-' +
      parts['month'] + '-' +
      parts['day'] + 'T' +
      parts['hour'] + ':' +
      parts['minute'];

    if (local === desired) matches.push(candidate);
  }

  if (matches.length !== 1) {
    throw Error(
      'This time is invalid or ambiguous in Detroit. ' +
      'Choose another time.'
    );
  }

  return matches[0];
}

export function formatDetroitTime(value?: string): string {
  if (!value || Number.isNaN(Date.parse(value))) {
    return 'Not recorded';
  }

  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Detroit',
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value)) + ' ET';
}
