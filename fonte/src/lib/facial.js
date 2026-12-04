// Reconhecimento facial (face-api.js). Tudo fica no objeto global "Facial".
//
// O que mudou para ficar mais rápido e errar menos:
//  • os modelos são carregados em paralelo, em segundo plano, assim que o site abre (e "aquecidos" com uma inferência
//    de teste), então na hora de usar a câmera já estão prontos;
//  • usa a GPU (WebGL) quando existe, com o detector leve em 224 px (160 px se só houver CPU);
//  • a MOLDURA guia a pessoa em tempo real (centralizar, aproximar/afastar, olhar de frente, endireitar a cabeça,
//    pouca luz, mais de um rosto) e só captura quando o rosto está bem posicionado — rostos bem enquadrados
//    geram descritores muito mais confiáveis;
//  • no cadastro são 6 capturas bem enquadradas (as de frente são a média de 2 quadros); na verificação o descritor é a MÉDIA de
//    vários quadros de frente;
//  • prova de vida por MOVIMENTO: a pessoa vira a cabeça para os dois lados (ordem sorteada) e volta a olhar de frente; o rosto
//    de antes e o de depois do giro precisam ser da mesma pessoa. (Não é à prova de vídeo/máscara: veja o LEIA-ME.)
const dormir = ms => new Promise(r => setTimeout(r, ms));

export const Facial = {
  fluxo: null,       // MediaStream da câmera ligada
  sessao: 0,         // muda a cada parar(): faz laços em andamento pararem sozinhos
  // Poses do cadastro: rostos em ângulos levemente diferentes fazem o sistema reconhecer a pessoa mesmo quando ela
  // não está exatamente como no cadastro (esse era o motivo de a SAÍDA falhar: todas as capturas eram idênticas).
  POSES: [
    { id: 'frente', texto: 'Olhe de frente' },
    { id: 'direita', texto: 'Vire à DIREITA' },
    { id: 'esquerda', texto: 'Vire à ESQUERDA' },
    { id: 'frente', texto: 'De frente de novo' },
    { id: 'direita', texto: 'DIREITA de novo' },
    { id: 'esquerda', texto: 'ESQUERDA de novo' }
  ],
  // Rodada extra para quem usa óculos: 2 capturas de frente COM os óculos (o modelo de rosto erra bem mais quando os óculos mudam)
  POSES_OCULOS: [
    { id: 'frente', texto: 'Olhe de frente' },
    { id: 'frente', texto: 'De frente de novo' }
  ],

  FAIXA_YAW: { livre: [0.35, 0.65], frente: [0.42, 0.58], esquerda: [0.58, 0.72], direita: [0.28, 0.42], giro: [0.06, 0.94] },
  // Verificação: a cabeça vira "de verdade" quando o nariz passa de 0,60 (esquerda) ou fica abaixo de 0,40 (direita) entre as bordas do rosto (0,50 = de frente)
  YAW_GIRO: 0.60,
  backend: '',       // 'webgl' (rápido) ou 'cpu'
  _pronto: null,
  tam: 224, ms: 0, teste: null,               // tamanho do detector, tempo médio por quadro (ms)
  luz: 128, _filtro: 'none', _luzN: 0, _luzCanvas: null, _cv: null, _semRosto: 0, _reforco: 0, _nQuadros: 0,

  // ---------- Modelos ----------
  carregar() {
    if (!this._pronto) this._pronto = this._carregar().catch(e => { this._pronto = null; throw e; });
    return this._pronto;
  },
  // Chame no início do site: carrega os modelos nos bastidores, sem travar a tela.
  precarregar() {
    const iniciar = () => this.carregar().catch(e => console.warn('Pré-carregamento do reconhecimento facial falhou:', e));
    'requestIdleCallback' in window ? requestIdleCallback(iniciar, { timeout: 1500 }) : setTimeout(iniciar, 400);
  },
  async _carregar() {
    if (typeof faceapi === 'undefined') throw new Error('A biblioteca face-api.js não foi carregada.');
    // ?facial=cpu ou ?facial=webgl força um dos dois; sem isso o site MEDE e escolhe o mais rápido neste computador
    this.backend = await this._escolherBackend(new URLSearchParams(location.search).get('facial'));
    this.tam = this.backend === 'cpu' ? 128 : 224;                      // tamanho de entrada do detector (adaptativo, veja _adaptar)
    const redes = [faceapi.nets.tinyFaceDetector, faceapi.nets.faceLandmark68Net, faceapi.nets.faceRecognitionNet];
    const de = url => Promise.all(redes.map(r => r.loadFromUri(url)));      // em paralelo
    try { await de('./modelos'); }
    catch (erro) {
      console.warn('Modelos locais indisponíveis, tentando pela internet…', erro);
      await de('https://raw.githubusercontent.com/justadudewhohacks/face-api.js/master/weights');
    }
    await this._aquecer();
  },

  // A placa de vídeo costuma ser MUITO mais rápida, mas em alguns computadores o navegador usa um WebGL "por software"
  // (sem aceleração) que é mais lento que o processador. Medimos uma conta parecida com a da rede neural nos dois e ficamos com o melhor.
  async _escolherBackend(forcado) {
    const tf = faceapi.tf;
    const usar = async nome => { try { if (!(await tf.setBackend(nome))) return false; await tf.ready(); return true; } catch { return false; } };
    const medir = async () => {                                              // 2 rodadas: a 1ª compila, a 2ª vale
      let ms = 0;
      for (let i = 0; i < 2; i++) {
        const t = performance.now();
        await tf.tidy(() => {
          const x = tf.randomNormal([1, 128, 128, 8]);
          const y = tf.relu(tf.conv2d(x, tf.randomNormal([3, 3, 8, 16]), 1, 'same'));
          return tf.relu(tf.conv2d(y, tf.randomNormal([3, 3, 16, 16]), 1, 'same')).sum();
        }).data();
        ms = performance.now() - t;
      }
      return ms;
    };
    if (forcado === 'cpu') { await usar('cpu'); return tf.getBackend(); }
    if (!(await usar('webgl'))) { await usar('cpu'); return tf.getBackend(); }
    if (forcado === 'webgl') return 'webgl';
    let gpu = Infinity;
    try { gpu = await medir(); } catch { /* WebGL instável: cai para o processador */ }
    this.teste = { gpu: Math.round(gpu) };
    if (gpu > 90 && (await usar('cpu'))) {
      let cpu = Infinity;
      try { cpu = await medir(); } catch { /* ignora */ }
      this.teste.cpu = Math.round(cpu);
      if (cpu < gpu * 0.8) return 'cpu';                                     // processador ganhou: fica nele
      await usar('webgl');
    } else if (!Number.isFinite(gpu)) { await usar('cpu'); }
    return tf.getBackend();
  },

  // A 1ª inferência é lenta (compila shaders). Fazemos agora, nos tamanhos que vamos usar, com uma imagem em branco.
  async _aquecer() {
    try {
      const c = document.createElement('canvas'); c.width = 320; c.height = 400;
      const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, 320, 400);
      await faceapi.detectAllFaces(c, this._opcoes());
      if (this.backend !== 'cpu') await faceapi.detectAllFaces(c, this._opcoesReforco());
      await faceapi.nets.faceLandmark68Net.detectLandmarks(c);
      await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(c);
    } catch (e) { console.warn('Aquecimento ignorado:', e); }
  },
  _opcoesReforco() { return this._opcoes(this.backend === 'cpu' ? 224 : 320, 0.28); },     // medido: acha rostos de 35% da moldura, lavados ou escuros
  _opcoes(tam = this.tam, limiar = 0.4) { return new faceapi.TinyFaceDetectorOptions({ inputSize: tam, scoreThreshold: limiar }); },
  metricas() { return { backend: this.backend, tam: this.tam, ms: Math.round(this.ms), teste: this.teste, luz: Math.round(this.luz) }; },

  // ---------- Câmera ----------
  // Pede permissão ao navegador (aparece o aviso "Permitir câmera") e liga o vídeo.
  // Em caso de erro, lança Error com .codigo = inseguro | sem-suporte | negada | sem-camera | ocupada | erro
  async camera(video) {
    this.parar();
    if (!window.isSecureContext) throw this._erro('inseguro');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw this._erro('sem-suporte');

    let fluxo;
    try {
      fluxo = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
        audio: false
      });
    } catch (e) {
      if (e && (e.name === 'OverconstrainedError' || e.name === 'ConstraintNotSatisfiedError')) {
        try { fluxo = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); }
        catch (e2) { throw this._traduzir(e2); }
      } else {
        throw this._traduzir(e);
      }
    }

    this.fluxo = fluxo;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = fluxo;
    try { await video.play(); }
    catch (e) { if (e.name !== 'AbortError') console.warn('Não foi possível iniciar o vídeo:', e); }
    return fluxo;
  },

  parar() {
    this.sessao++;
    if (this.fluxo) { this.fluxo.getTracks().forEach(t => t.stop()); this.fluxo = null; }
    document.querySelectorAll('video').forEach(v => { v.srcObject = null; });
  },

  _erro(codigo) { const e = new Error(codigo); e.codigo = codigo; return e; },
  _traduzir(e) {
    console.error('Erro ao acessar a câmera:', e);
    const nome = e && e.name;
    if (nome === 'NotAllowedError' || nome === 'PermissionDeniedError' || nome === 'SecurityError') return this._erro('negada');
    if (nome === 'NotFoundError' || nome === 'DevicesNotFoundError') return this._erro('sem-camera');
    if (nome === 'NotReadableError' || nome === 'TrackStartError' || nome === 'AbortError') return this._erro('ocupada');
    return this._erro('erro');
  },

  async _esperarVideo(video) {
    const limite = Date.now() + 8000;
    while ((video.readyState < 2 || !video.videoWidth) && Date.now() < limite) await dormir(50);
  },
  // Próximo quadro de vídeo (sem prender a tela); cai para um pequeno atraso se a aba estiver em segundo plano
  _quadro() {
    return new Promise(ok => {
      let feito = false;
      const fim = () => { if (!feito) { feito = true; ok(); } };
      setTimeout(fim, 60); requestAnimationFrame(fim);
    });
  },

  // ---------- Moldura: avalia se o rosto está bem posicionado ----------
  _guiaPend: '', _guiaN: 0,
  _estado(moldura, guia) {
    if (!moldura) return;
    if (moldura.dataset.guia === guia) { this._guiaN = 0; this._guiaPend = ''; return; }
    if (this._guiaPend !== guia) { this._guiaPend = guia; this._guiaN = 1; } else this._guiaN++;
    if (!moldura.dataset.guia || this._guiaN >= 2) { moldura.dataset.guia = guia; this._guiaN = 0; this._guiaPend = ''; }   // evita a moldura "piscar"
  },
  // Entrega mensagens à tela sem repetir e sem trocar o texto a cada quadro (menos re-renderização = tela parada, sem tremer)
  _ouvinte(aoStatus) {
    let ultima = '', t = 0;
    return (m, tipo, info) => {
      const etapa = tipo + '|' + (info ? info.i : '');
      if (m + '|' + etapa === ultima) return;
      const agora = Date.now();
      if (ultima.endsWith('|' + etapa) && agora - t < 450) return;     // mesma etapa: só a dica mudou, espera um pouco
      ultima = m + '|' + etapa; t = agora;
      aoStatus(m, tipo, info);
    };
  },

  // Parte do vídeo que aparece dentro da moldura (o vídeo é cortado com object-fit: cover)
  _visivel(video) {
    const W = video.clientWidth || 280, H = video.clientHeight || 340, vw = video.videoWidth, vh = video.videoHeight;
    const k = Math.max(W / vw, H / vh), visW = W / k, visH = H / k;
    return { offX: (vw - visW) / 2, offY: (vh - visH) / 2, visW, visH };
  },

  // Mede o brilho médio do que aparece na moldura (de vez em quando, para não pesar) e liga um realce automático:
  // em ambiente escuro o quadro é clareado ANTES da detecção — era uma das causas de "não identifica o rosto".
  _medirLuz(video, a) {
    if (++this._luzN % 3 !== 1) return;
    try {
      const c = this._luzCanvas || (this._luzCanvas = Object.assign(document.createElement('canvas'), { width: 16, height: 16 }));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.filter = 'none'; g.drawImage(video, a.offX, a.offY, a.visW, a.visH, 0, 0, 16, 16);
      const px = g.getImageData(0, 0, 16, 16).data;
      let soma = 0;
      for (let i = 0; i < px.length; i += 4) soma += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      this.luz = soma / (px.length / 4);
      if (this.luz < 48) this._filtro = 'brightness(1.8) contrast(1.15)';
      else if (this.luz < 72) this._filtro = 'brightness(1.4) contrast(1.1)';
      else if (this.luz >= 205) this._filtro = 'brightness(.82)';
      else if (this.luz > 98) this._filtro = 'none';                         // histerese: só desliga bem acima do limite
    } catch { this.luz = 128; }
  },

  // Desenha num canvas pequeno SÓ o pedaço que a moldura mostra: o rosto ocupa ~50% da imagem, então o detector leve enxerga
  // bem mesmo com entrada pequena — e a conversão do vídeo (640×480) é bem mais barata.
  _recorte(video) {
    if (!video.videoWidth) { const v = this._cv || (this._cv = document.createElement('canvas')); v.width = v.height = 8; return v; }   // câmera ainda sem imagem
    const a = this._visivel(video), W = this.tam <= 128 ? 224 : 288, H = Math.round(W * a.visH / a.visW);
    this._medirLuz(video, a);
    const cv = this._cv || (this._cv = document.createElement('canvas'));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.filter = this._filtro;
    g.drawImage(video, a.offX, a.offY, a.visW, a.visH, 0, 0, W, H);
    g.filter = 'none';
    return cv;
  },

  // r = detecção (com marcos faciais quando houver). `esp` = área visível da moldura ({offX,offY,visW,visH}) ou o próprio <video>.
  // Devolve { ok, dica }.
  avaliar(r, esp, pose = 'livre') {
    if (esp && esp.videoWidth) esp = this._visivel(esp);
    const box = r.detection.box, a = esp;
    const u = 1 - ((box.x + box.width / 2) - a.offX) / a.visW;   // 0 = esquerda da tela (o vídeo é espelhado)
    const v = ((box.y + box.height / 2) - a.offY) / a.visH;
    const tam = box.height / a.visH;                              // altura do rosto em relação à moldura

    if (tam < 0.34) return { ok: false, dica: 'Aproxime o rosto' };
    if (tam > 0.84) return { ok: false, dica: 'Afaste um pouco o rosto' };
    const folga = pose === 'giro' ? 0.12 : 0;                      // girando, o rosto anda um pouco dentro da moldura: tolera mais
    if (u < 0.34 - folga) return { ok: false, dica: 'Mova o rosto para a direita' };
    if (u > 0.66 + folga) return { ok: false, dica: 'Mova o rosto para a esquerda' };
    if (v < 0.28) return { ok: false, dica: 'Abaixe um pouco o rosto' };
    if (v > 0.68) return { ok: false, dica: 'Suba um pouco o rosto' };
    if (this.luz < 34) return { ok: false, dica: 'Muito escuro. Procure mais luz' };
    if (this.luz > 240) return { ok: false, dica: 'Luz forte demais. Evite contraluz' };
    if (!r.landmarks) return { ok: true, dica: '', parcial: true };     // posição boa; os marcos faciais ainda serão calculados

    const p = r.landmarks.positions;
    const yaw = (p[30].x - p[0].x) / (p[16].x - p[0].x);          // ≈ 0,5 quando olha de frente
    const [y0, y1] = this.FAIXA_YAW[pose] || this.FAIXA_YAW.livre;
    if (yaw < y0 || yaw > y1) {
      const dica = pose === 'esquerda' ? 'Vire um pouco à ESQUERDA'
        : pose === 'direita' ? 'Vire um pouco à DIREITA' : 'Olhe de frente';
      return { ok: false, dica, pose: true, yaw };
    }
    const olhoE = this._centro(r.landmarks.getLeftEye()), olhoD = this._centro(r.landmarks.getRightEye());
    const inclinacao = Math.abs(Math.atan2(olhoD.y - olhoE.y, olhoD.x - olhoE.x) * 180 / Math.PI);
    if (inclinacao > 18 && inclinacao < 162) return { ok: false, dica: 'Endireite a cabeça', yaw };
    return { ok: true, dica: '', yaw };
  },
  _centro(pts) { return { x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: pts.reduce((s, q) => s + q.y, 0) / pts.length }; },

  // Marcos faciais (68 pontos) de UMA detecção. É o mesmo que .withFaceLandmarks(), mas só rodamos quando o rosto
  // já está mais ou menos na moldura (quadros ruins custam só a detecção, que é a parte barata).
  async _marcos(entrada, det) {
    const [rosto] = await faceapi.extractFaces(entrada, [det]);
    const lm = await faceapi.nets.faceLandmark68Net.detectLandmarks(rosto);
    return lm.shiftBy(det.box.x, det.box.y);
  },

  // Descritor (128 números) calculado no vídeo em resolução cheia, igual ao do cadastro (mantém os rostos comparáveis).
  async _descritor(video) {
    const r = await faceapi.detectSingleFace(video, this._opcoes(this.backend === 'cpu' ? 224 : 320, 0.4)).withFaceLandmarks().withFaceDescriptor();
    return r ? { descriptor: r.descriptor, detection: r.detection } : null;
  },

  // Lê um quadro: acha o rosto, avalia a moldura e atualiza a cor dela.
  // Devolve { r, ok, dica } — com `descritor`, quando o quadro é bom, r.descriptor vem preenchido.
  async _ler(video, moldura, descritor = false, pose = 'livre') {
    const t0 = performance.now();
    const entrada = this._recorte(video), esp = { offX: 0, offY: 0, visW: entrada.width, visH: entrada.height };
    // Busca reforçada (entrada maior + limiar mais baixo, pega rostos pequenos, tortos ou lavados pela luz): liga depois de 2 quadros
    // sem rosto e FICA ligada por 12 quadros depois de dar certo (antes ela alternava "achou / não achou" a cada quadro).
    let dets = [];
    if (this._reforco > 0 && this._reforco % 5 !== 0) {                // modo reforçado (a cada 5 quadros volta a testar o modo normal)
      dets = await faceapi.detectAllFaces(entrada, this._opcoesReforco());
      this._reforco = dets.length ? this._reforco - 1 : this._reforco;
    } else {
      dets = await faceapi.detectAllFaces(entrada, this._opcoes());
      if (dets.length) this._reforco = 0;                              // o modo normal voltou a funcionar
      else if (++this._semRosto >= 2) {
        dets = await faceapi.detectAllFaces(entrada, this._opcoesReforco());
        if (dets.length) this._reforco = 14;                           // fica reforçado por ~14 quadros
      }
    }
    if (dets.length) this._semRosto = 0;
    this._cronometrar(t0);

    if (!dets.length) { this._estado(moldura, 'procurando'); return { r: null, ok: false, dica: 'Coloque o rosto na moldura' }; }
    dets.sort((a, b) => b.box.area - a.box.area);
    const det = dets[0], outro = dets[1];
    if (outro && outro.score > 0.6 && outro.box.area > det.box.area * 0.35) {
      this._estado(moldura, 'ajustar'); return { r: { detection: det }, ok: false, dica: 'Mais de um rosto. Fique sozinho(a)' };
    }
    let r = { detection: det }, av = this.avaliar(r, esp, pose);
    if (av.ok) {                                                      // posição boa: agora vale gastar com os marcos faciais
      r.landmarks = await this._marcos(entrada, det);
      av = this.avaliar(r, esp, pose);
      if (av.ok && descritor) {
        const d = await this._descritor(video);
        if (d) { r = { ...r, descriptor: d.descriptor, detection: d.detection }; } else av = { ok: false, dica: 'Fique parado' };
      }
      this._cronometrar(t0);
    }
    this._estado(moldura, av.ok ? 'alinhado' : 'ajustar');
    return { r, ...av };
  },

  // Mede o tempo por quadro e ajusta o tamanho do detector: dispositivo lento → entrada menor; rápido → maior (rostos pequenos).
  _cronometrar(t0) {
    const dt = performance.now() - t0;
    this.ms = this.ms ? this.ms * 0.8 + dt * 0.2 : dt;
    if (++this._nQuadros % 8) return;
    const tamanhos = [128, 160, 224, 320], i = tamanhos.indexOf(this.tam);
    if (this.ms > (this.backend === 'cpu' ? 650 : 260) && i > 0) this.tam = tamanhos[i - 1];
    else if (this.ms < (this.backend === 'cpu' ? 180 : 45) && i < tamanhos.length - 1 && i >= 0) this.tam = tamanhos[i + 1];
  },

  // ---------- Guia ao vivo: só orienta (cor da moldura + dica), sem capturar nada ----------
  guiar(video, moldura, aoStatus = () => {}) {
    aoStatus = this._ouvinte(aoStatus);
    const s = this.sessao; let ativo = true;
    (async () => {
      try { await this.carregar(); await this._esperarVideo(video); } catch { return; }
      while (ativo && s === this.sessao) {
        try {
          const L = await this._ler(video, moldura);
          if (ativo && s === this.sessao) aoStatus(L.ok ? 'Rosto bem posicionado' : L.dica, L.ok ? 'ok' : '');
        } catch (e) { console.warn(e); }
        await this._quadro();
      }
      if (moldura && s === this.sessao) this._estado(moldura, 'procurando');
    })();
    return { parar() { ativo = false; } };
  },

  // ---------- Cadastro: coleta n capturas bem enquadradas, em poses levemente diferentes ----------
  // aoStatus(mensagem, tipo, { i, n })   Lança Error (com a dica do problema) se não conseguir.
  async coletar(video, moldura, n = this.POSES.length, aoStatus = () => {}, poses = this.POSES) {
    try { return await this._coletar(video, moldura, n, this._ouvinte(aoStatus), poses); }
    finally { if (moldura) delete moldura.dataset.giro; }
  },
  async _coletar(video, moldura, n, aoStatus, poses) {
    const s = this.sessao;
    await this.carregar(); await this._esperarVideo(video);
    const rostos = [], limite = Date.now() + 90000;
    const dist = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
    let estaveis = 0, ultima = 0, motivo = '', primeira = null;
    aoStatus(poses[0].texto, 'pose', { i: 0, n });
    while (rostos.length < n && Date.now() < limite) {
      if (s !== this.sessao) return rostos;
      const pose = poses[rostos.length % poses.length];
      if (moldura) { if (pose.id === 'frente') delete moldura.dataset.giro; else moldura.dataset.giro = pose.id; }   // seta mostrando para que lado virar
      // Com o rosto já bem enquadrado no quadro anterior, calcula o descritor neste mesmo quadro (evita detectar duas vezes)
      const querDescritor = estaveis >= 1 && Date.now() - ultima >= 500;
      const L = await this._ler(video, moldura, querDescritor, pose.id);
      if (s !== this.sessao) return rostos;
      if (!L.ok) { motivo = L.dica; estaveis = 0; primeira = null; aoStatus(L.dica, 'ajustar', { i: rostos.length, n }); await this._quadro(); continue; }
      estaveis++;
      if (!querDescritor) { aoStatus('Fique parado', 'segurar', { i: rostos.length, n }); await this._quadro(); continue; }
      if (!L.r.descriptor || L.r.detection.score < 0.7) continue;               // quadro ruim: tenta o próximo
      let d = Array.from(L.r.descriptor);                                        // array simples: vai em JSON
      // Capturas DE FRENTE são a base da comparação no ponto: cada uma é a média de 2 quadros (menos ruído = reconhece melhor e erra menos)
      if (pose.id === 'frente' && !primeira) { primeira = d; ultima = Date.now(); continue; }
      if (primeira) { if (dist(primeira, d) < 0.3) d = d.map((x, i) => (x + primeira[i]) / 2); primeira = null; }
      rostos.push(d);
      ultima = Date.now(); estaveis = 0;
      if (rostos.length < n) aoStatus(poses[rostos.length % poses.length].texto, 'pose', { i: rostos.length, n });
      else aoStatus('Rosto capturado!', 'coletando', { i: n, n });
    }
    if (rostos.length < n) throw new Error(motivo || 'Não consegui capturar. Mais luz e rosto na moldura.');
    return rostos;
  },

  // ---------- Verificação (ponto e login): moldura + prova de vida por MOVIMENTO + descritor médio ----------
  // 1) enquadrar e olhar de frente  2) virar a cabeça para um lado e depois para o outro (ordem sorteada a cada vez)
  // 3) voltar a olhar de frente: o descritor é a média dos quadros de frente de ANTES e de DEPOIS do giro, e todos precisam ser da
  // mesma pessoa (se alguém trocar de lugar com outra pessoa no meio do movimento, a verificação recomeça).
  // A comparação com o rosto cadastrado é feita no servidor. Retorna o descritor (128 números) ou null (cancelado).
  // aoStatus(mensagem, etapa)  etapa: 'procurando' | 'giro1' | 'giro2' | 'confirmando'.  Lança Error se esgotar o tempo.
  async capturarComGiro(video, moldura, aoStatus = () => {}) {
    aoStatus = this._ouvinte(aoStatus);
    const s = this.sessao, cancelado = () => s !== this.sessao;
    await this.carregar(); await this._esperarVideo(video);
    const dist = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
    const alvoFim = this.backend === 'cpu' ? 2 : 3;                                     // quadros de frente DEPOIS do giro
    const limite = Date.now() + 90000, LADO = { esquerda: 'ESQUERDA', direita: 'DIREITA' };
    const sorteio = crypto.getRandomValues(new Uint8Array(1))[0] & 1;                   // a ordem muda a cada tentativa: um vídeo gravado não serve
    const ordem = sorteio ? ['esquerda', 'direita'] : ['direita', 'esquerda'];
    const limpar = () => { if (moldura) delete moldura.dataset.giro; };
    let fase = 'alinhar', estaveis = 0, passo = 0, seguidos = 0, perdidos = 0, desde = 0, motivo = '';
    let inicio = [], fim = [];
    const recomecar = texto => { fase = 'alinhar'; estaveis = 0; passo = 0; seguidos = 0; perdidos = 0; inicio = []; fim = []; limpar(); if (texto) aoStatus(texto, 'procurando'); };
    aoStatus('Procurando rosto…', 'procurando');

    try {
      while (Date.now() < limite) {
        if (cancelado()) return null;

        if (fase === 'alinhar' || fase === 'frente') {            // olhar de frente: antes do giro (alinhar) e depois dele (frente)
          const L = await this._ler(video, moldura, estaveis >= 1, 'frente');
          if (cancelado()) return null;
          if (!L.ok) {
            motivo = L.dica; estaveis = 0;
            if (fase === 'frente' && ++perdidos > 40) recomecar('Perdi o rosto. Recomeçando…');
            else aoStatus(fase === 'frente' ? 'Olhe de frente' : L.dica, fase === 'frente' ? 'confirmando' : 'procurando');
            await this._quadro(); continue;
          }
          perdidos = 0;
          if (!L.r.descriptor) { estaveis++; aoStatus(fase === 'frente' ? 'Fique parado' : 'Fique parado', fase === 'frente' ? 'confirmando' : 'procurando'); await this._quadro(); continue; }
          if (fase === 'alinhar') {
            inicio.push(Array.from(L.r.descriptor));
            if (inicio.length >= 1) { fase = 'giro'; passo = 0; seguidos = 0; desde = Date.now(); }
          } else {
            fim.push(Array.from(L.r.descriptor));
            aoStatus('Confirmando…', 'confirmando');
            if (fim.length >= alvoFim) {
              const todos = [...inicio, ...fim];
              const media = todos[0].map((_, i) => todos.reduce((t, a) => t + a[i], 0) / todos.length);
              if (todos.every(a => dist(a, media) < 0.4)) { limpar(); return media; }     // mesma pessoa do começo ao fim
              motivo = 'O rosto mudou. Fique sozinho(a)';
              recomecar(motivo);
            }
          }
          await this._quadro(); continue;
        }

        // fase === 'giro': vira para o lado pedido (o lado é o da PESSOA; a imagem na tela é espelhada, como num espelho)
        const lado = ordem[passo], etapa = passo === 0 ? 'giro1' : 'giro2';
        if (moldura) moldura.dataset.giro = lado;
        const L = await this._ler(video, moldura, false, 'giro');
        if (cancelado()) return null;
        if (Date.now() - desde > 15000) { motivo = 'Não vi o giro. Vire devagar'; recomecar(motivo); continue; }
        if (!L.ok) {
          motivo = L.dica; seguidos = 0;
          if (++perdidos > 40) recomecar('Perdi o rosto. Recomeçando…'); else aoStatus(L.dica, etapa);
          await this._quadro(); continue;
        }
        perdidos = 0;
        const virou = L.yaw != null && (lado === 'esquerda' ? L.yaw >= this.YAW_GIRO : L.yaw <= 1 - this.YAW_GIRO);
        seguidos = virou ? seguidos + 1 : 0;
        aoStatus(Date.now() - desde > 7000 ? `Vire mais para a ${LADO[lado]}` : (passo === 0 ? `Vire para a ${LADO[lado]}` : `Agora para a ${LADO[lado]}`), etapa);
        if (seguidos >= 2) {                                      // 2 quadros seguidos virado: vale
          passo++; seguidos = 0; desde = Date.now();
          if (passo >= ordem.length) { fase = 'frente'; estaveis = 0; limpar(); aoStatus('Agora olhe de frente', 'confirmando'); }
        }
        await this._quadro();
      }
      throw new Error(motivo || 'Não consegui ver o rosto. Centralize-o, com boa luz.');
    } finally { limpar(); }
  }
};
