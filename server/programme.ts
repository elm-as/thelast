import type { Cover } from '../shared/types.ts'

type Unit = [name: string, credits: number]

/** Maquette de Licence 1 Droit, tronc commun. Une couleur de couverture par type d'unité. */
const PROGRAMME: { semester: 1 | 2; type: string; cover: Cover; units: Unit[] }[] = [
  { semester: 1, type: 'fondamentale', cover: 'rouge', units: [['Droit des personnes', 6], ['État et Constitution', 6], ['Introduction à la science juridique', 6]] },
  { semester: 1, type: 'méthodologie', cover: 'marine', units: [['Initiation à la méthodologie juridique', 2], ['Histoire comparée des institutions', 2], ['Droit romain', 2]] },
  { semester: 1, type: 'transversale', cover: 'sapin', units: [['Introduction au droit communautaire', 3], ['Institutions judiciaires', 3]] },
  { semester: 2, type: 'fondamentale', cover: 'rouge', units: [['Droit de la famille', 6], ['Régimes politiques', 6], ['Relations internationales', 6]] },
  { semester: 2, type: 'méthodologie', cover: 'marine', units: [['Logique et argumentation juridique', 4], ['Éducation aux valeurs', 2]] },
  { semester: 2, type: 'transversale', cover: 'sapin', units: [['Anglais juridique', 3], ['Informatique', 3]] },
]

export const programmeCourses = () =>
  PROGRAMME.flatMap(({ semester, type, cover, units }) =>
    units.map(([name, credits]) => ({ name, subject: `${credits} crédits, ${type}`, cover, semester })))
