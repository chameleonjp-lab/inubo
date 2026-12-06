import { renderResultDogPortrait } from './result-dog-portrait';
import { language, t, type Language } from './i18n';
import { intentUrl } from './share';

const labels: Record<Language, readonly [string,string,string,string,string,string]> = {
  ja: ['画像の保存と投稿','結果画像を保存','Xの投稿画面を開く','画像を準備中です。','保存した画像は投稿画面で添付してください。','画像を作れませんでした。本文とURLは共有できます。'],
  en: ['Save image and share','Save result image','Open X composer','Preparing the image.','Save the image, then attach it in X.','The image could not be created. You can still share the text and link.'],
  es: ['Guardar y compartir','Guardar imagen del resultado','Abrir el editor de X','Preparando la imagen.','Guarda la imagen y adjúntala en X.','No se pudo crear la imagen. Puedes compartir el texto y el enlace.'],
  'pt-BR': ['Salvar e compartilhar','Salvar a imagem do resultado','Abrir publicação no X','Preparando a imagem.','Salve a imagem e anexe-a no X.','Não foi possível criar a imagem. Você ainda pode compartilhar o texto e o link.'],
  'zh-Hans': ['保存图片并分享','保存结果图片','打开 X 发帖页面','正在准备图片。','请保存图片，再到 X 的帖子里添加。','无法生成图片，仍可分享文字和链接。'],
  fr: ['Enregistrer et partager','Enregistrer l’image du résultat','Ouvrir le post sur X','Préparation de l’image.','Enregistrez l’image puis joignez-la sur X.','Impossible de créer l’image. Le texte et le lien restent partageables.'],
  de: ['Bild speichern und teilen','Ergebnisbild speichern','X-Beitragseditor öffnen','Bild wird erstellt.','Das Bild speichern und in X anhängen.','Das Bild konnte nicht erstellt werden. Text und Link können weiterhin geteilt werden.'],
  ko: ['이미지 저장 및 공유','결과 이미지 저장','X 게시물 작성 열기','이미지를 준비하는 중입니다.','이미지를 저장한 뒤 X 게시물에 첨부하세요.','이미지를 만들지 못했습니다. 텍스트와 링크를 공유할 수 있습니다.'],
  ru: ['Сохранить и поделиться','Сохранить изображение результата','Открыть редактор X','Изображение готовится.','Сохраните изображение и прикрепите его в X.','Не удалось создать изображение. Текстом и ссылкой можно поделиться.'],
  it: ['Salva e condividi','Salva l’immagine del risultato','Apri l’editor di X','Preparazione dell’immagine.','Salva l’immagine e allegala in X.','Impossibile creare l’immagine. Puoi condividere testo e collegamento.'],
  'zh-Hant': ['儲存圖片並分享','儲存結果圖片','開啟 X 貼文編輯器','正在準備圖片。','請儲存圖片，再到 X 的貼文中附加。','無法產生圖片，仍可分享文字和連結。'],
  id: ['Simpan dan bagikan','Simpan gambar hasil','Buka penulisan pos X','Gambar sedang disiapkan.','Simpan gambar lalu lampirkan di X.','Gambar gagal dibuat. Teks dan tautan masih bisa dibagikan.'],
  tr: ['Kaydet ve paylaş','Sonuç görselini kaydet','X gönderi ekranını aç','Görsel hazırlanıyor.','Görseli kaydedip X gönderisine ekle.','Görsel oluşturulamadı. Metin ve bağlantıyı paylaşabilirsin.'],
  vi: ['Lưu và chia sẻ','Lưu ảnh kết quả','Mở trình soạn bài trên X','Đang chuẩn bị ảnh.','Lưu ảnh rồi đính kèm trong bài đăng X.','Không thể tạo ảnh. Bạn vẫn có thể chia sẻ văn bản và liên kết.'],
  th: ['บันทึกและแชร์','บันทึกภาพผลลัพธ์','เปิดหน้าสร้างโพสต์ X','กำลังเตรียมภาพ','บันทึกภาพแล้วแนบในโพสต์ X','สร้างภาพไม่ได้ แต่ยังแชร์ข้อความและลิงก์ได้'],
};

const str = (el: Element | null) => el?.textContent?.trim() ?? '';
const directText = (el: Element | null) => el ? Array.from(el.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim() : '';
type LocalResult = {
  name: string;
  courseDog: string;
  value: string;
  unit: string;
  title: string;
  best: string;
  timeRows: [string,string][];
  trickDetail: string;
  near: [string,string];
  stamps: string[];
  hero: { fill: string[]; border: string; ink: string; radial: boolean; band: number; ornaments: string[] };
  locale: Language;
};

function snapshot(root: HTMLElement): LocalResult {
  const total = str(root.querySelector('[data-testid="total"]'));
  const unit = str(root.querySelector('.total-unit'));
  const celebration = root.querySelector<HTMLElement>('.result-celebration');
  const computed = celebration ? getComputedStyle(celebration) : null;
  const background = computed?.backgroundImage ?? '';
  return {
    hero: {
      fill: background.match(/color\(srgb [^)]+\)|rgba?\([^)]+\)|#[0-9a-f]+/gi) ?? [],
      border: computed?.borderTopColor ?? '#8f1931',
      ink: computed?.color ?? '#360913',
      radial: background.startsWith('radial-gradient'),
      band: Number(celebration?.dataset.resultBand ?? 0),
      ornaments: Array.from(celebration?.querySelectorAll('.result-ornament') ?? [], str),
    },
    name: t('イヌボー'),
    courseDog: str(root.querySelector('.res-course')),
    value: total,
    unit,
    title: str(root.querySelector('.result-title')),
    best: str(root.querySelector('.total-wrap .best-paw')),
    timeRows: Array.from(root.querySelectorAll('.breakdown .row')).map((row): [string,string] => {
      const dd = row.querySelector('dd');
      const best = str(dd?.querySelector('.best-paw') ?? null);
      return [str(row.querySelector('dt')), [directText(dd), best].filter(Boolean).join(' · ')];
    }),
    trickDetail: str(root.querySelector('.trick-detail')),
    near: [str(root.querySelector('.near-miss h3')),str(root.querySelector('.near-miss p'))],
    stamps: Array.from(root.querySelectorAll('.stamp-new'), str),
    locale: language(),
  };
}

function paint(data: LocalResult, portrait: HTMLCanvasElement | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const W = 920, left = 94, right = 826, width = right-left, center = W/2;
  const text: {line:string;x:number;y:number;font:string;color:string}[] = [];
  const panel: {x:number;y:number;w:number;h:number;r:number;fill:string;stroke?:string}[] = [];
  let y = 78;
  const glyphs = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(data.locale,{granularity:'grapheme'}) : null;
  const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(data.locale,{granularity:'word'}) : null;
  const ink = '#252b39', muted = '#505766';
  function add(value: string, size: number, weight: number, color = ink, x = center,
               max = width - 36, align: 'center'|'left'|'right' = 'center') {
    if (!value) return;
    const font = weight + ' ' + size + 'px system-ui, -apple-system, "Noto Sans CJK JP", sans-serif';
    ctx!.font = font;
    let line = '';
    const push = () => {
      const content = line.trim();
      if (!content) return;
      const w = ctx!.measureText(content).width;
      text.push({line:content,x:x-(align==='center'?w/2:align==='right'?w:0),y,font,color});
      y += Math.ceil(size * 1.35);
    };
    const split = (v:string) => glyphs ? Array.from(glyphs.segment(v),g=>g.segment) : Array.from(v);
    const tokens = words ? Array.from(words.segment(value),w=>w.segment).flatMap(w=>ctx!.measureText(w).width>max?split(w):[w]) : split(value);
    for (const word of tokens) {
      if (line && ctx!.measureText(line + word).width > max) { push(); line = word.trimStart(); }
      else line += word;
    }
    push();
  }
  add(data.name, 43, 900);
  add(data.courseDog, 29, 650, muted);
  let portraitY = 0;
  if (portrait) { portraitY = y + 2; y += 230; }
  y += 14;
  const top = y - 9;
  // Score and the smaller unit share a baseline, like the game result hero.
  const face='px system-ui, -apple-system, "Noto Sans CJK JP", sans-serif';
  let mainSize=88, unitSize=37, scoreWidth=0, unitWidth=0;
  const gap=data.unit ? 11 : 0;
  for(;;){
    ctx.font='900 '+mainSize+face;scoreWidth=ctx.measureText(data.value).width;
    ctx.font='800 '+unitSize+face;unitWidth=ctx.measureText(data.unit).width;
    if(scoreWidth+gap+unitWidth<=width-160 || mainSize<=40)break;
    mainSize-=4;unitSize=Math.max(22,Math.round(mainSize*.42));
  }
  const scoreLeft=center-(scoreWidth+gap+unitWidth)/2;
  text.push({line:data.value,x:scoreLeft,y,font:'900 '+mainSize+face,color:data.hero.ink});
  if(data.unit)text.push({line:data.unit,x:scoreLeft+scoreWidth+gap,y:y+Math.round((mainSize-unitSize)*.88),font:'800 '+unitSize+face,color:data.hero.ink});
  y+=Math.ceil(mainSize*1.35);
  add(data.title, 36, 825, data.hero.ink, center, width - 100);
  if(data.best){y+=7;add(data.best,27,800,data.hero.ink);}
  const bottom = y + 10;
  y += 43;
  const lines: number[] = [];
  for (const [label,value] of data.timeRows) {
    const rowTop = y;
    add(label, 29, 645, muted, left + 6, 325, 'left');
    const firstEnd = y;
    y = rowTop;
    add(value, 31, 820, ink, right - 6, 365, 'right');
    y = Math.max(firstEnd,y) + 11;
    lines.push(y);
    y += 14;
  }
  if (data.trickDetail) {y+=10;add(data.trickDetail,27,650,muted);}
  if(data.near.some(Boolean)){
    y+=18;const nearTop=y-11;
    for(const [i,d] of data.near.entries())add(d,i?26:29,i?635:785,ink,left+18,width-36,'left');
    panel.push({x:left,y:nearTop,w:width,h:y-nearTop+9,r:18,fill:'#fff4e5'});y+=16;
  }
  if(data.stamps.length){
    y+=12;
    for(const stamp of data.stamps)add(stamp,26,730,ink);
  }
  canvas.width = W;
  canvas.height = y + 83;
  ctx.fillStyle = '#f7f0e8';ctx.fillRect(0,0,W,canvas.height);
  const box = (x:number,y:number,w:number,h:number,r:number,fill:string|CanvasGradient,stroke?:string) => {
    ctx.fillStyle=fill;ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.stroke();}
  };
  box(40,39,840,canvas.height-78,31,'#fffefa');
  const hero = data.hero.radial ? ctx.createRadialGradient(center,(top+bottom)/2,0,center,(top+bottom)/2,width*.55)
    : ctx.createLinearGradient(left,top,right,bottom);
  const colors = data.hero.fill.length>=2 ? data.hero.fill : ['#fff2f2','#f0cccf'];
  colors.forEach((color,i)=>hero.addColorStop(i/(colors.length-1),color));
  box(left,top,width,bottom-top,23,hero,data.hero.border);
  if(data.hero.band>=4){
    ctx.globalAlpha=.52;
    box(left+7,top+7,width-14,bottom-top-14,18,'transparent',data.hero.border);
    ctx.globalAlpha=1;
  }
  ctx.font='24px system-ui';ctx.fillStyle=data.hero.border;ctx.globalAlpha=.57;ctx.textBaseline='top';
  data.hero.ornaments.forEach((s,i)=>{
    const pair=Math.floor(i/2), row=(pair*5+i%2*2)%13, offset=Math.floor(pair/6)*16;
    ctx.fillText(s,i%2?right-50-offset:left+25+offset,top+9+row*(bottom-top-37)/13);
  });
  ctx.globalAlpha=1;
  if (portrait) ctx.drawImage(portrait, center - 180, portraitY, 360, 234);
  panel.forEach(p=>box(p.x,p.y,p.w,p.h,p.r,p.fill,p.stroke));
  ctx.strokeStyle='#e0d9cf';ctx.lineWidth=2;
  for (const row of lines) {ctx.beginPath();ctx.moveTo(left,row);ctx.lineTo(right,row);ctx.stroke();}
  ctx.textBaseline='top';
  for (const item of text) {ctx.font=item.font;ctx.fillStyle=item.color;ctx.fillText(item.line,item.x,item.y);}
  return canvas;
}

export function mountResultImage(root: HTMLElement, text: string, url: string, openText: () => void, dogId: Parameters<typeof renderResultDogPortrait>[0]): {share():void;dispose():void} {
  const data = snapshot(root);
  const words = labels[data.locale];
  const details = document.createElement('details');
  const label = document.createElement('summary');
  const status = document.createElement('p');
  const save = document.createElement('a');
  const post = document.createElement('a');
  details.className='result-image-actions';
  label.textContent=words[0]; save.textContent=words[1]; post.textContent=words[2]; status.textContent=words[3];
  status.setAttribute('role','status');
  save.hidden=true; save.download='inubo-result.png';
  post.href=intentUrl(text,url); post.target='_blank'; post.rel='noopener noreferrer';
  details.append(label,status,save,post);
  root.querySelector('[data-testid="share-fallback"]')?.before(details);
  let alive=true, busy=false, failed=false;
  let current: {file:File|null;href:string}|null=null;
  const fail = () => {if(alive){failed=true;status.textContent=words[5];}};
  const generate = () => {
    if (!alive) return;
    try {
      paint(data, renderResultDogPortrait(dogId)).toBlob(blob => {
        if(!alive)return;
        if(!blob){fail();return;}
        try {
          const file = typeof File === 'function' ? new File([blob],'inubo-result.png',{type:'image/png'}) : null;
          const href = URL.createObjectURL(blob);
          current = {file,href};save.href=href;save.hidden=false;status.textContent=words[4];
        } catch { fail(); }
      },'image/png');
    } catch { fail(); }
  };
  if (document.fonts?.status==='loading') document.fonts.ready.then(generate,generate);
  else generate();
  return {
    share() {
      if(!alive||busy)return;
      const prepared=current;
      if(!prepared){details.open=true;if(failed)openText();return;}
      const file=prepared.file;
      const files=file?[file]:[];
      const payload={files,text,url};
      let native=false;
      try {native=!!file&&typeof navigator.share==='function'&&navigator.canShare?.({files})===true&&navigator.canShare(payload)===true;}catch {}
      if(!native){details.open=true;save.click();openText();return;}
      busy=true;
      const settle=(error?:unknown)=>{
        if(!alive)return;
        busy=false;
        if(error && (error as {name?:string}).name!=='AbortError') details.open=true;
      };
      try {Promise.resolve(navigator.share(payload)).then(()=>settle(),settle);}catch(error){settle(error);}
    },
    dispose() {
      alive=false;
      if(current)URL.revokeObjectURL(current.href);
      current=null;
      save.removeAttribute('href');
      details.remove();
    }
  };
}
