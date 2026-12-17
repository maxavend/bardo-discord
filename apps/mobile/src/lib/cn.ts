// cn(): igual que activity-app/src/lib/utils.js (clsx + tailwind-merge), con los
// tamaños de texto propios del tema (text-2xs, text-11, text-13…) reconocidos
// como tamaño y no como color, para que no se pisen con text-foreground.
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['2xs', '11', '13', '15', '17', '19', '20', '24'] }],
      'font-family': [{ font: ['sans', 'sans-medium', 'sans-semibold', 'sans-bold', 'heading', 'heading-medium', 'heading-semibold', 'heading-bold'] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
