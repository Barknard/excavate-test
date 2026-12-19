import { GROUND } from './materials.js';
import { GROUND_PICK, GROUND_ICONS } from './tbicons.js';

export function materialPicker(onPick) {
  const dialog = document.createElement('dialog');
  dialog.className = 'materials';
  dialog.setAttribute('aria-label','Ground materials');
  const title = document.createElement('h2');
  title.textContent = 'Choose material';
  const close = document.createElement('button');
  close.textContent = '×';
  close.setAttribute('aria-label','Close');
  close.onclick = () => dialog.close();
  title.append(close);
  dialog.append(title);
  const grid = document.createElement('div');
  for (const id of GROUND_PICK) {
    const button = document.createElement('button');
    const icon = document.createElement('img');
    icon.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(GROUND_ICONS[id]);
    icon.alt = '';
    const labels = {8:'Turf',9:'Hot mix asphalt',17:'Wet concrete',19:'Asphalt emulsion'};
    button.append(icon, labels[id] || GROUND[id].name);
    button.onclick = () => { dialog.close(); onPick(id); };
    grid.append(button);
  }
  dialog.append(grid);
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  return current => {
    for (const [index,child] of Array.from(grid.children).entries())
      child.setAttribute('aria-pressed',String(GROUND_PICK[index] === current));
    dialog.showModal();
  };
}
