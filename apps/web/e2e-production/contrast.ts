import { expect, type Locator, type Page } from '@playwright/test';

/** The strongest contrast between two thin lines, compared across their middle, edges included. */
export async function lineContrast(page: Page, first: Locator, second: Locator): Promise<number> {
  const across = async (target: Locator): Promise<number[]> => {
    const box = (await target.boundingBox())!;
    const clip = {
      x: Math.floor(box.x + box.width / 2),
      y: Math.floor(box.y) - 2,
      width: 1,
      height: Math.ceil(box.height) + 4,
    };
    const source = (await page.screenshot({ clip, animations: 'disabled' })).toString('base64');
    return page.evaluate(async (data) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${data}`;
      await picture.decode();
      const context = document.createElement('canvas').getContext('2d')!;
      context.drawImage(picture, 0, 0);
      return Array.from({ length: picture.naturalHeight }, (_, y) => {
        const [r, g, b] = [...context.getImageData(0, y, 1, 1).data].map((value) => {
          const c = value / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      });
    }, source);
  };
  const [one, two] = [await across(first), await across(second)];
  return Math.max(
    ...one.map((value, y) => (Math.max(value, two[y]!) + 0.05) / (Math.min(value, two[y]!) + 0.05)),
  );
}

/** The lowest contrast between `target`'s ink and any pixel actually painted behind it. */
export async function worstContrast(page: Page, target: Locator): Promise<number> {
  const { ink, clip } = await target.evaluate((element) => {
    // A colour transition the last measurement left running would read as half-transparent ink.
    for (const animation of element.getAnimations()) animation.finish();
    // The text's own box, not the padding or the rounded corners around it.
    const range = document.createRange();
    range.selectNodeContents(element);
    const { x, y, width, height } = range.getBoundingClientRect();
    // A clamped title's range also covers the lines it hides.
    const end = Math.min(y + height, element.getBoundingClientRect().bottom);
    return { ink: getComputedStyle(element).color, clip: { x, y, width, height: end - y } };
  });
  expect(ink).toMatch(/^rgb\(/);
  const hide = await page.addStyleTag({
    content:
      'main * { color: transparent !important; transition: none !important } main svg { visibility: hidden }',
  });
  const image = (await page.screenshot({ clip, animations: 'disabled' })).toString('base64');
  await hide.evaluate((style) => (style as HTMLStyleElement).remove());
  return page.evaluate(
    async ({ source, color }) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${source}`;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const luminance = (r: number, g: number, b: number) => {
        const [lr, lg, lb] = [r, g, b].map((value) => {
          const c = value / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
      };
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      const text = luminance(r!, g!, b!);
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let worst = 21;
      for (let i = 0; i < data.length; i += 4) {
        const behind = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
        worst = Math.min(worst, (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05));
      }
      return worst;
    },
    { source: image, color: ink },
  );
}
