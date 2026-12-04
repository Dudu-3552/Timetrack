import { Api } from './api.js';
// Localização atual (GPS / Wi-Fi) + distância até o local de trabalho.
//
// Por que antes só funcionava "por latitude e longitude" (digitada/simulada)?
//  • o código pedia SÓ alta precisão (GPS) com limite de 15 s; em computadores, que não têm GPS, isso quase sempre
//    estoura o tempo ou dá "posição indisponível" — mesmo com a localização do Windows ligada;
//  • a mensagem de erro era genérica e não dizia o que fazer.
// Agora: pedimos DUAS leituras ao mesmo tempo — uma rápida (Wi-Fi/rede, aceita cache recente) e uma precisa (GPS) — e
// ficamos com a melhor. Se a precisa não vier, a rápida já serve. E o erro explica o que ligar.
export const PRECISAO_MAX = 100;   // mesma regra do servidor: soma-se no máximo 100 m de imprecisão ao raio

export const Localizacao = {
  suportado() { return typeof navigator !== 'undefined' && 'geolocation' in navigator; },

  // 'granted' | 'denied' | 'prompt' | 'desconhecida'
  async permissao() {
    try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'desconhecida'; }
  },

  // Devolve a melhor posição obtida (menor margem de erro). aoProgresso(pos) é chamado a cada melhora.
  //   alvo   = margem de erro (m) boa o bastante para parar na hora
  //   limite = tempo máximo (ms) esperando uma leitura melhor
  obter({ alvo = 40, limite = 12000, aoProgresso } = {}) {
    return new Promise((resolver, rejeitar) => {
      if (!this.suportado()) return rejeitar({ code: 0 });
      let melhor = null, ultimoErro = null, fim = false, ativos = 2, relogio = 0, vigia = null;

      const concluir = (ok, valor) => {
        if (fim) return; fim = true;
        clearTimeout(relogio);
        if (vigia !== null) navigator.geolocation.clearWatch(vigia);
        ok ? resolver(valor) : rejeitar(valor);
      };
      const aoLer = pos => {
        if (fim) return;
        if (!melhor || pos.coords.accuracy < melhor.coords.accuracy) { melhor = pos; aoProgresso && aoProgresso(pos); }
        if (melhor.coords.accuracy <= alvo) concluir(true, melhor);
      };
      const aoFalhar = e => {
        if (fim) return;
        if (e.code === 1) return concluir(false, e);                          // permissão negada: não adianta esperar
        if (!ultimoErro || e.code === 2) ultimoErro = e;
        if (--ativos <= 0 && !melhor) concluir(false, ultimoErro);
      };

      // 1) leitura rápida: qualquer precisão, aceita posição de até 2 min atrás
      navigator.geolocation.getCurrentPosition(aoLer, aoFalhar, { enableHighAccuracy: false, timeout: 9000, maximumAge: 120000 });
      // 2) leitura precisa (GPS): observa por alguns segundos e fica com a melhor
      vigia = navigator.geolocation.watchPosition(aoLer, aoFalhar, { enableHighAccuracy: true, timeout: limite, maximumAge: 0 });
      relogio = setTimeout(() => (melhor ? concluir(true, melhor) : concluir(false, ultimoErro || { code: 3 })), limite);
    });
  },

  distancia(lat1, lng1, lat2, lng2) {   // Haversine, em metros
    const rad = x => x * Math.PI / 180, a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  },

  // `local` = local de trabalho do funcionário (vem do servidor). O servidor confere de novo ao registrar o ponto.
  async verificar(local, opcoes) {
    const { coords: c } = await this.obter(opcoes);
    const base = { lat: c.latitude, lng: c.longitude, precisao: Math.round(c.accuracy) };
    if (!local) return { estado: 'sem_local', ...base };
    const d = Math.round(this.distancia(c.latitude, c.longitude, local.lat, local.lng));
    return { estado: d <= local.raio + Math.min(c.accuracy, PRECISAO_MAX) ? 'ok' : 'fora', distancia: d, local, ...base };
  },

  // Texto e passos para cada tipo de erro
  explicar(e) {
    const codigo = e && e.code;
    if (codigo === 1) return {
      titulo: 'Permissão de localização negada',
      texto: 'O navegador está bloqueando a localização deste site.',
      passos: ['Clique no cadeado (ou no ícone de localização) ao lado do endereço do site.', 'Em “Localização”, escolha Permitir.', 'Volte aqui e toque em “Tentar de novo”.']
    };
    if (codigo === 2) return {
      titulo: 'O aparelho não conseguiu descobrir onde você está',
      texto: 'Isso costuma ser a localização desligada no sistema, não no site.',
      passos: ['Windows: Configurações → Privacidade e segurança → Localização. Ligue “Serviços de localização” e “Permitir que aplicativos de desktop acessem sua localização”.',
        'Ligue o Wi-Fi (mesmo usando cabo): é ele que ajuda o computador a se localizar.',
        'Celular: ative a Localização/GPS e, se possível, use “Alta precisão”.', 'Depois toque em “Tentar de novo”.']
    };
    if (codigo === 3) return {
      titulo: 'A localização demorou demais',
      texto: 'Não deu tempo de obter a posição. Em ambientes fechados o sinal é fraco.',
      passos: ['Chegue perto de uma janela ou saia para uma área aberta.', 'Verifique se o Wi-Fi/GPS estão ligados.', 'Toque em “Tentar de novo”.']
    };
    if (codigo === 0) return { titulo: 'Navegador sem localização', texto: 'Use uma versão atual do Chrome, Edge, Firefox ou Safari.', passos: [] };
    return { titulo: 'Não foi possível obter a localização', texto: 'Tente novamente em alguns instantes.', passos: [] };
  },
  mensagemErro(e) { const x = this.explicar(e); return `${x.titulo}. ${x.texto}`; },

  // “-7.0949, -41.4726” (como o Google Maps copia) → { lat, lng } ou null
  lerCoordenadas(texto) {
    const m = String(texto || '').replace(/,/g, ' ').match(/-?\d+(?:\.\d+)?/g);
    if (!m || m.length < 2) return null;
    const lat = parseFloat(m[0]), lng = parseFloat(m[1]);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  },

  // Busca o endereço (OpenStreetMap/Nominatim). Opcional: se falhar, a pessoa usa o GPS ou digita as coordenadas.
  async buscarEndereco(texto) {
    return Api.get('/geocodificar?q=' + encodeURIComponent(texto));   // o servidor consulta o OpenStreetMap: { lat, lng, nome }
  }
};
