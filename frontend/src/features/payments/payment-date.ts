const IST_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function istDateTimeInputToIso(value: string): string {
  const match = IST_INPUT_PATTERN.exec(value);
  if (!match) {
    throw new Error("Invalid IST date-time value.");
  }

  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    throw new Error("Invalid IST date-time value.");
  }

  const instant = new Date(`${value}:00+05:30`);
  if (Number.isNaN(instant.getTime())) {
    throw new Error("Invalid IST date-time value.");
  }
  return instant.toISOString();
}
