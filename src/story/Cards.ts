// =============================================================
//  Cartes illustrées : une grande image, une phrase, un titre.
//  Elles racontent l'histoire aux moments clés, sans mur de texte.
//  Les images (dessinées avec Gemini) vont dans public/story/<id>.jpg ou .png :
//  une carte dont l'image n'existe pas encore n'est simplement pas montrée.
// =============================================================

export interface Card {
  id: string;
  header: string;
  title: string;
  caption: string;
}

export const CARDS: Record<string, Card> = {
  'intro-road': { id: 'intro-road', header: 'PROLOGUE', title: 'The Road', caption: 'Happy is back home for the first time. Tonight, he is visiting his father’s village.' },
  'intro-owl': { id: 'intro-owl', header: 'PROLOGUE', title: 'Azé-tin', caption: 'An owl comes out of the night. The tire bursts right at the village sign.' },
  'intro-ayaba': { id: 'intro-ayaba', header: 'ACT I', title: 'Ayaba', caption: 'The village seems asleep. A little girl waits in the dark. She already knows what he is looking for.' },
  'dossi-mirror': { id: 'dossi-mirror', header: 'ACT I', title: 'The Mirror', caption: 'In the rear-view mirror, Mama Dossi’s true face.' },
  'story-deal': { id: 'story-deal', header: 'TEN YEARS AGO', title: 'The Deal', caption: 'Drowning in debt, chief Houngbo makes a deal with kpayo smugglers.' },
  'story-loko': { id: 'story-loko', header: 'TEN YEARS AGO', title: 'Loko', caption: 'To build his station, he has Loko, the sacred iroko, cut down. Dah Agossou had forbidden it.' },
  'story-feast': { id: 'story-feast', header: 'TEN YEARS AGO', title: 'The Festival', caption: 'That same night, Houngbo throws a great festival for the whole village.' },
  'story-fire': { id: 'story-fire', header: 'TEN YEARS AGO', title: 'The Fire', caption: 'The barrels explode. 63 dead. Dah Agossou pushes Ayaba into the lagoon. Kossi is the only survivor.' },
  'story-azevi': { id: 'story-azevi', header: 'TODAY', title: 'Azévi', caption: 'Without Loko, the dead had no funeral. They stayed. They are the Azévi.' },
  'story-rite': { id: 'story-rite', header: 'TODAY', title: 'The Rite', caption: 'To free them: the healer’s calabash, three plants, and the whole truth. The funeral they never had.' },
};

// La page du journal « Ce que je sais » qui fait apparaître chaque carte d'histoire
export const JOURNAL_CARD: Record<string, string> = {
  deal: 'story-deal', loko: 'story-loko', feast: 'story-feast', fire: 'story-fire',
  rites: 'story-azevi', azevi: 'story-azevi', free: 'story-rite',
};

export const ENDING_IDS = ['survivor', 'azevi', 'ashes', 'healer'] as const;

// Quelles images existent vraiment (vérifié une fois au démarrage)
const found = new Map<string, string>();

export async function probeCards(): Promise<void> {
  const base = import.meta.env.BASE_URL;
  const ids = [...Object.keys(CARDS), ...ENDING_IDS.map((e) => `ending-${e}`)];
  await Promise.all(ids.map(async (id) => {
    // on charge vraiment l'image (elle est ainsi prête à l'affichage) ; la première extension qui marche gagne
    for (const ext of ['jpg', 'png', 'webp']) {
      const url = `${base}story/${id}.${ext}`;
      const ok = await new Promise<boolean>((res) => {
        const img = new Image();
        img.onload = () => res(img.naturalWidth > 0);
        img.onerror = () => res(false);
        img.src = url;
      });
      if (ok) { found.set(id, url); return; }
    }
  }));
}

export function cardImage(id: string): string | null {
  return found.get(id) ?? null;
}
