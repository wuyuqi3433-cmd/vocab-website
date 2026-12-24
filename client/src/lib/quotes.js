export const QUOTES = [
  { t: 'Learning never exhausts the mind.', a: 'Leonardo da Vinci' },
  { t: 'Well begun is half done.', a: 'Aristotle' },
  { t: 'It always seems impossible until it is done.', a: 'Nelson Mandela' },
  { t: 'The best way out is always through.', a: 'Robert Frost' },
  { t: 'What we learn with pleasure we never forget.', a: 'Alfred Mercier' },
  { t: 'One language sets you in a corridor for life.', a: 'Frank Smith' },
  { t: 'Don’t watch the clock; do what it does. Keep going.', a: 'Sam Levenson' },
  { t: 'You miss 100% of the shots you don’t take.', a: 'Wayne Gretzky' },
  { t: 'Per aspera ad astra.', a: 'Latin Proverb' },
  { t: 'Fall seven times, stand up eight.', a: 'Japanese Proverb' },
  { t: 'Knowledge is power.', a: 'Francis Bacon' },
  { t: 'Reading is to the mind what exercise is to the body.', a: 'Richard Steele' },
  { t: 'Practice is the best of all instructors.', a: 'Publilius Syrus' },
  { t: 'Step by step one goes very far.', a: 'Spanish Proverb' },
  { t: 'He who has a why to live can bear almost any how.', a: 'Friedrich Nietzsche' },
  { t: 'Knowing is not enough; we must apply.', a: 'Johann Wolfgang von Goethe' },
  { t: 'The journey of a thousand miles begins with a single step.', a: 'Laozi' },
  { t: 'A room without books is like a body without a soul.', a: 'Cicero' },
  { t: 'To have another language is to possess a second soul.', a: 'Charlemagne' },
  { t: 'Patience is bitter, but its fruit is sweet.', a: 'Jean-Jacques Rousseau' },
  { t: 'Do what you can, with what you have, where you are.', a: 'Theodore Roosevelt' },
  { t: 'We must use time as a tool, not as a couch.', a: 'John F. Kennedy' },
  { t: 'An investment in knowledge pays the best interest.', a: 'Benjamin Franklin' },
  { t: 'He who knows patience knows peace.', a: 'Chinese Proverb' },
  { t: 'No man is free who is not master of himself.', a: 'Epictetus' },
  { t: 'In the middle of difficulty lies opportunity.', a: 'Albert Einstein' },
  { t: 'Action is the foundational key to all success.', a: 'Pablo Picasso' },
  { t: 'Words are the dress of thoughts.', a: 'Samuel Johnson' },
  { t: 'Language is the road map of a culture.', a: 'Rita Mae Brown' },
  { t: 'Start where you are. Use what you have. Do what you can.', a: 'Arthur Ashe' },
  { t: 'Diligence is the mother of good fortune.', a: 'Miguel de Cervantes' },
  { t: 'The roots of education are bitter, but the fruit is sweet.', a: 'Aristotle' },
  { t: 'By failing to prepare, you are preparing to fail.', a: 'Benjamin Franklin' },
  { t: 'Simplicity is the ultimate sophistication.', a: 'Clare Boothe Luce' },
  { t: 'He who opens a school door, closes a prison.', a: 'Victor Hugo' },
  { t: 'What you do today can improve all your tomorrows.', a: 'Ralph Marston' },
  { t: 'Smooth seas do not make skillful sailors.', a: 'African Proverb' },
];

export function getDailyQuote() {
  const start = new Date(new Date().getFullYear(), 0, 0);
  const dayOfYear = Math.floor((Date.now() - start) / 86400000);
  const q = QUOTES[dayOfYear % QUOTES.length];
  return `“${q.t}”${q.a ? ` — ${q.a}` : ''}`;
}
