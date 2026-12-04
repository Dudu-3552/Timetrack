import { useEffect } from 'react';
import { useSessao, useRota, useAgora, BotaoTema, TELAS, TELA_INICIAL } from './contexto.jsx';
import { Calculo } from './lib/calculo.js';
import { Icone, Avatar, Carregando } from './ui.jsx';
import Login from './telas/Login.jsx';
import Cadastro from './telas/Cadastro.jsx';
import CadastroRosto from './telas/CadastroRosto.jsx';
import Inicio from './telas/Inicio.jsx';
import Localizacao from './telas/Localizacao.jsx';
import ReconhecimentoFacial from './telas/ReconhecimentoFacial.jsx';
import PontoRegistrado from './telas/PontoRegistrado.jsx';
import Registros from './telas/Registros.jsx';
import CadastrarRosto from './telas/CadastrarRosto.jsx';
import EmpresaPainel from './telas/EmpresaPainel.jsx';
import EmpresaEquipe from './telas/EmpresaEquipe.jsx';
import EmpresaLocais from './telas/EmpresaLocais.jsx';
import EmpresaPagamento from './telas/EmpresaPagamento.jsx';
import Relatorio from './telas/Relatorio.jsx';
import AdminPainel from './telas/AdminPainel.jsx';
import AdminUsuarios from './telas/AdminUsuarios.jsx';
import AdminRegistros from './telas/AdminRegistros.jsx';
import Privacidade from './telas/Privacidade.jsx';
import RecuperarSenha from './telas/RecuperarSenha.jsx';
import Conta from './telas/Conta.jsx';
import TrocarSenhaObrigatoria from './telas/TrocarSenha.jsx';
import AceiteObrigatorio from './telas/Aceite.jsx';

const COMPONENTES = {
  login: Login, cadastro: Cadastro, 'cadastro-rosto': CadastroRosto, inicio: Inicio, registros: Registros,
  'verificacao-localizacao': Localizacao, 'reconhecimento-facial': ReconhecimentoFacial, 'ponto-registrado': PontoRegistrado, 'cadastrar-rosto': CadastrarRosto,
  'empresa-painel': EmpresaPainel, 'empresa-equipe': EmpresaEquipe, 'empresa-pagamento': EmpresaPagamento, 'empresa-locais': EmpresaLocais, relatorio: Relatorio,
  'admin-painel': AdminPainel, 'admin-usuarios': AdminUsuarios, 'admin-registros': AdminRegistros,
  privacidade: Privacidade, conta: Conta, 'recuperar-senha': RecuperarSenha
};

const ITENS_MENU = {
  funcionario: [['inicio', 'inicio', 'Início'], ['registros', 'historico', 'Registros'], ['conta', 'chave', 'Conta']],
  empresa: [['empresa-painel', 'painel', 'Painel'], ['empresa-equipe', 'equipe', 'Equipe'], ['empresa-pagamento', 'dinheiro', 'Salários'], ['empresa-locais', 'pino', 'Locais'], ['admin-registros', 'historico', 'Pontos'], ['relatorio', 'relatorio', 'Relatórios'], ['conta', 'chave', 'Conta']],
  admin: [['admin-painel', 'escudo', 'Painel'], ['admin-usuarios', 'usuario', 'Usuários'], ['empresa-equipe', 'equipe', 'Equipes'], ['empresa-pagamento', 'dinheiro', 'Salários'], ['admin-registros', 'historico', 'Pontos'], ['relatorio', 'relatorio', 'Relatórios'], ['conta', 'chave', 'Conta']]
};
const PAPEIS = { admin: 'Administrador', empresa: 'Empresa', funcionario: 'Funcionário' };

function Menu({ tela }) {
  const { usuario, sair } = useSessao(), { ir } = useRota();
  return (
    <aside className="menu" id="menu">
      {usuario && (
        <>
          <div className="menu-marca"><img src="imagens/logo.svg" alt="" width="36" height="36" /><span className="nome-marca">Time<span>Track</span></span></div>
          <nav className="menu-itens" aria-label="Navegação principal">
            {ITENS_MENU[usuario.tipo].map(([t, ic, rotulo]) => (
              <button key={t} type="button" className={(t === tela ? 'ativo ' : '') + (t === 'conta' ? 'item-conta' : '')} aria-current={t === tela ? 'page' : undefined} onClick={() => ir(t)}>
                <Icone n={ic} /><span>{rotulo}</span>
              </button>
            ))}
            <button type="button" className="menu-sair" id="menu-sair" onClick={async () => { await sair(); ir('login'); }}><Icone n="sair" /><span>Sair</span></button>
          </nav>
          <div className="menu-rodape">
            <div className="menu-usuario"><Avatar nome={usuario.nome} tipo={usuario.tipo} /><div><b>{usuario.nome}</b><span>{PAPEIS[usuario.tipo]}</span></div></div>
            <BotaoTema />
          </div>
        </>
      )}
    </aside>
  );
}

// Painel de marca: aparece só em telas largas, no login e no cadastro
function PainelMarca() {
  const agora = new Date(useAgora(1000)), p = n => String(n).padStart(2, '0');
  const extenso = agora.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <aside className="marca" aria-hidden="true">
      <div className="marca-topo"><img src="imagens/logo.svg" alt="" width="44" height="44" /><span className="nome-marca">Time<span>Track</span></span></div>
      <div className="mostrador">
        <svg viewBox="-220 -220 440 440" className="mostrador-mostrador">
          <circle className="mostrador-anel" r="200" /><circle className="mostrador-anel fraco" r="150" /><circle className="mostrador-anel fraco" r="100" />
          <circle className="marca-minuto" r="188" strokeDasharray="1.5 18.19" />
          <circle className="marca-hora" r="188" strokeDasharray="2.5 95.93" strokeDashoffset="1.25" />
          <g transform={`rotate(${agora.getSeconds() * 6})`}><circle className="ponto-segundos" cx="0" cy="-200" r="6" /></g>
        </svg>
        <div className="mostrador-texto">
          <time className="relogio-grande"><span className="hm">{p(agora.getHours())}:{p(agora.getMinutes())}</span><span className="seg">:{p(agora.getSeconds())}</span></time>
          <p className="data-extenso">{extenso.charAt(0).toUpperCase() + extenso.slice(1)}</p>
        </div>
      </div>
      <div className="marca-rodape">
        <p className="chamada">Ponto confirmado pelo seu rosto e pelo seu local.</p>
        <p className="subtitulo">Controle • Gestão • Confiança</p>
      </div>
    </aside>
  );
}

export default function App() {
  const { usuario, pronto } = useSessao();
  const { nome, params, chave, ir } = useRota();

  // Destino efetivo (guarda de acesso): sem login → login; papel errado → tela inicial do papel; logado em tela pública → início
  const cfg = TELAS[nome];
  let destino = nome;
  if (!cfg) destino = usuario ? TELA_INICIAL[usuario.tipo] : 'login';
  else if (!cfg.publica && !usuario) destino = 'login';
  else if (!cfg.publica && !cfg.papeis.includes(usuario.tipo)) destino = TELA_INICIAL[usuario.tipo];
  else if (cfg.publica && !cfg.aberta && usuario) destino = TELA_INICIAL[usuario.tipo];
  useEffect(() => { if (pronto && destino !== nome) ir(destino, {}, { trocar: true }); }, [pronto, destino, nome, ir]);

  // Abrir o index.html direto (file://) bloqueia a API e a câmera
  if (location.protocol === 'file:') {
    return (
      <div className="palco" data-modo="publico"><div className="conteudo"><main><section className="tela">
        <div className="aviso-camera bloqueio"><span className="aviso-icone"><Icone n="alerta" /></span><b>Abra pelo servidor</b>
          <p>O TimeTrack precisa do servidor Python. No terminal do VSCode rode <code>python servidor.py</code> e abra o endereço que ele mostrar (ex.: http://localhost:8080).</p></div>
      </section></main></div></div>
    );
  }
  if (!pronto) return <div className="palco" data-modo="foco"><div className="conteudo"><Carregando /></div></div>;

  // Pendências exigidas pelo servidor (senha a trocar, aceite da política): nada mais aparece até resolver. A política em si pode ser lida.
  const pendente = usuario && nome !== 'privacidade' ? (usuario.trocar_senha ? TrocarSenhaObrigatoria : usuario.precisa_aceite ? AceiteObrigatorio : null) : null;
  if (pendente) {
    const Pendencia = pendente;
    return (
      <div className="palco" id="palco" data-modo="publico">
        <PainelMarca />
        <div className="tema-flutuante"><BotaoTema /></div>
        <div className="conteudo"><main id="app"><Pendencia /></main></div>
      </div>
    );
  }

  const cfgDestino = TELAS[destino] || TELAS.login, Tela = COMPONENTES[destino] || Login;
  const modo = cfgDestino.publica ? 'publico' : cfgDestino.foco ? 'foco' : 'app';
  return (
    <div className="palco" id="palco" data-modo={modo}>
      <PainelMarca />
      <Menu tela={destino} />
      {modo === 'publico' && <div className="tema-flutuante"><BotaoTema /></div>}
      <div className="conteudo">
        {modo === 'app' && usuario && (
          <header className="topo-mobile">
            <div className="marca-mini"><img src="imagens/logo.svg" alt="" /><span>Time<span style={{ color: 'var(--cor-link)' }}>Track</span></span></div>
            <div className="acoes-topo-mobile">
              <button type="button" className={'botao-icone' + (destino === 'conta' ? ' ativo' : '')} id="topo-conta" aria-label="Conta" title="Conta" onClick={() => ir('conta')}><Icone n="chave" /></button>
              <BotaoTema />
            </div>
          </header>
        )}
        <main id="app"><Tela key={chave} params={destino === nome ? params : {}} /></main>
      </div>
    </div>
  );
}
