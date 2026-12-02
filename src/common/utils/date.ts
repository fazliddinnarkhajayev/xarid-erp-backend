/** Biznes sanasi (YYYY-MM-DD) kompaniya vaqt mintaqasida. Storno yozuvlari shu sana bilan yoziladi. */
export function today(tz = process.env.APP_TZ || 'Asia/Tashkent'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
