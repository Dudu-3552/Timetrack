import { useEffect, useState } from 'react';
import { Api } from '../lib/api.js';
import { useSessao, useRota, TELA_INICIAL } from '../contexto.jsx';
import { Icone } from '../ui.jsx';

// Política de Privacidade e Termos de Uso (VERSÃO 3). Texto-base escrito para o TimeTrack: antes de lançar publicamente,
// peça a um(a) advogado(a) para revisar. Ao mudar o texto de forma relevante, aumente VERSAO_POLITICA no servidor.py:
// todos os usuários terão que aceitar de novo. O nome do responsável e o contato vêm da configuração do servidor
// (TIMETRACK_OPERADOR_NOME e TIMETRACK_CONTATO_PRIVACIDADE).
export default function Privacidade() {
  const { usuario } = useSessao(), { ir } = useRota();
  const [info, setInfo] = useState(null);
  useEffect(() => { Api.get('/publico').then(setInfo).catch(() => setInfo({})); }, []);
  const operador = (info && info.operador) || 'TimeSync';
  const contato = (info && info.contato) || 'tim3sync00@gmail.com';
  const anos = (info && info.retencao_anos) || 5;
  const voltar = () => ir(usuario ? TELA_INICIAL[usuario.tipo] : 'login');

  return (
    <section className="tela documento">
      <header className="cabecalho">
        <button className="botao-icone" type="button" onClick={voltar} aria-label="Voltar"><Icone n="voltar" /></button>
        <h2>Política de Privacidade e Termos de Uso</h2>
      </header>
      <p className="suave">1º de dezembro de 2026</p>

      <h3>1. Quem é quem?</h3>
      <p>O <b>TimeTrack</b> é uma plataforma de registro de ponto por reconhecimento facial e localização, mantida pela empresa <b>{operador}</b>. Contato sobre privacidade: <b>{contato}</b>.</p>
      <p>Cada <b>empresa</b> que usa o TimeTrack decide porque e como registra o ponto dos seus funcionários: em relação a esses dados, a empresa é a <b>controladora</b> e nós atuamos como <b>operadores</b>, tratando os dados conforme as instruções dela. Em relação aos dados da própria conta da empresa e aos dados de segurança da plataforma, nós somos controladores.</p>

      <h3>2. Quais dados tratamos?</h3>
      <ul>
        <li><b>Conta:</b> nome, e-mail e senha. A senha é guardada apenas de forma embaralhada (hash), nunca em texto.</li>
        <li><b>Rosto (dado biométrico):</b> conjuntos de números calculados no seu aparelho a partir da imagem da câmera, usados para reconhecer você. <b>Não guardamos fotos nem vídeos.</b> Além dos números do cadastro, o sistema pode guardar os de alguns pontos recentes em que o seu rosto foi reconhecido com muita certeza (no máximo 7), para continuar te reconhecendo quando a luz ou a sua aparência mudam um pouco.</li>
        <li><b>Localização:</b> as coordenadas do GPS <b>no momento em que você registra o ponto</b>, e a precisão informada pelo aparelho. Não acompanhamos você o dia todo.</li>
        <li><b>Registros de ponto:</b> entrada ou saída, data e hora (do servidor), local e distância até o local de trabalho.</li>
        <li><b>Segurança e auditoria:</b> endereço IP, navegador/aparelho e sinais de inconsistência (por exemplo, GPS sem precisão ou captura repetida), usados para proteger as contas e apontar possíveis fraudes.</li>
        <li><b>Salário e jornada:</b> o <b>salário base</b> que a empresa informa para você, a carga horária, o dia em que você entrou na empresa e as regras de pagamento da empresa (hora extra, desconto, dias de trabalho e folgas). Com elas, e com os seus registros de ponto, o sistema calcula e mostra a <b>previsão do seu salário do mês</b>.</li>
        <li><b>Aceite:</b> data e versão desta política que você aceitou.</li>
      </ul>

      <h3>3. Para que usamos?</h3>
      <p>Para identificar você (e conferir que é você mesmo(a) diante da câmera: a verificação pede que você vire a cabeça para os lados, e esse movimento é analisado no seu aparelho, sem gravação), registrar e mostrar a sua jornada, conferir se o ponto foi batido no local definido pela empresa, proteger o sistema contra fraudes e acessos indevidos, cumprir obrigações legais e atender os seus direitos. Não vendemos dados pessoais e não os usamos para publicidade.</p>

      <h3>4. Base legal:</h3>
      <ul>
        <li><b>Rosto e localização:</b> é de seu <b>consentimento específico e destacado</b>, dado ao criar a conta ou ao aceitar esta política. Você pode retirá-lo a qualquer momento apagando o seu rosto em “Conta”. Sem o rosto cadastrado não é possível bater o ponto por reconhecimento facial: converse com a sua empresa sobre outra forma de registro.</li>
        <li><b>Registro da jornada e cálculo da previsão do salário:</b> execução do contrato de trabalho e cumprimento de obrigações legais da empresa. A previsão mostrada no TimeTrack é informativa e não substitui a folha de pagamento.</li>
        <li><b>Segurança e prevenção a fraudes:</b> legítimo interesse, limitado ao necessário.</li>
      </ul>

      <h3>5. Com quem compartilhamos?</h3>
      <ul>
        <li>Com a <b>empresa</b> à qual você está vinculado(a): ela vê os seus registros de ponto, a sua situação na equipe e o salário que ela mesma definiu para você. Você vê apenas o seu próprio salário; outros funcionários não veem o seu.</li>
        <li>Com provedores que mantêm o sistema funcionando (hospedagem e envio de e-mails de verificação), sob dever de sigilo.</li>
        <li>O endereço digitado pela empresa ao cadastrar um local é consultado no serviço público <b>OpenStreetMap/Nominatim</b>. Dados de funcionários não são enviados.</li>
        <li>Com autoridades, quando a lei ou uma ordem judicial exigir.</li>
      </ul>

      <h3>6. Por quanto tempo guardamos?</h3>
      <ul>
        <li><b>Registros de ponto:</b> são guardados por até <b>{anos} anos</b>, e depois são apagados automaticamente.</li>
        <li><b>Rosto (cadastro e pontos recentes guardados):</b> até você apagá-lo, sair da empresa (a empresa remover você da equipe) ou excluir a conta.</li>
        <li><b>Conta excluída:</b> nome, e-mail e rosto são apagados de imediato; os registros de ponto permanecem com a empresa, sem identificar você, até o fim do prazo acima.</li>
        <li><b>Sessões</b> expiram em 14 dias. <b>Cópias de segurança</b> são mantidas por poucas semanas e protegidas.</li>
      </ul>

      <h3>7. Como protegemos?</h3>
      <p>Conexão criptografada (HTTPS), senhas com hash forte, acesso restrito ao banco de dados e às cópias de segurança, separação entre os dados de cada empresa, limite de tentativas de login e de reconhecimento facial; se houver um incidente que possa causar risco relevante, avisaremos as pessoas afetadas e as autoridades competentes, como a lei determina.</p>

      <h3>8. Seus direitos (LGPD, art. 18):</h3>
      <p>Você pode pedir: confirmação de que tratamos seus dados; <b>acesso</b> (em “Conta” → “Baixar meus dados”); correção; <b>eliminação</b> (em “Conta” → “Excluir minha conta”, respeitando os prazos legais de guarda); portabilidade; informação sobre com quem compartilhamos; e <b>revogação do consentimento</b> (“Apagar meu rosto”). Para o que não estiver na tela, escreva para <b>{contato}</b>. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>

      <h3>9. Limites da tecnologia:</h3>
      <p>Reconhecimento facial e GPS podem errar e podem ser enganados. Se o seu rosto não for reconhecido, você pode tentar de novo ou pedir à sua empresa um registro manual do ponto. Os <b>sinais de inconsistência</b> mostrados à empresa são apenas indicativos: não significam, por si sós, que houve fraude, e não devem ser usados para punir sem verificação humana.</p>

      <h3>10. Termos de uso:</h3>
      <ul>
        <li>A conta é <b>pessoal e intransferível</b>. Não empreste sua senha nem registre o ponto por outra pessoa.</li>
        <li>É proibido fraudar o sistema (localização falsa, fotos ou vídeos no lugar do rosto, reenvio de capturas) e tentar acessar dados de outras pessoas ou empresas. Contas envolvidas podem ser suspensas.</li>
        <li>A <b>empresa</b> é responsável por informar os seus funcionários sobre o uso do TimeTrack, por ter base legal para o tratamento e por verificar se o uso atende às normas trabalhistas aplicáveis (por exemplo, a Portaria MTP nº 671/2021, sobre sistemas de registro eletrônico de ponto).</li>
        <li>O serviço é oferecido “como está”, sem garantia de funcionamento ininterrupto. Podemos alterar estes termos; mudanças relevantes exigem um novo aceite seu.</li>
      </ul>

      <h3>11. Mudanças da política e termos de uso:</h3>
      <p>Se alguma política ou termo de uso forem alterados, publicaremos uma nova versão e pediremos o seu aceite antes de você continuar usando o TimeTrack.</p>

      <h2>TimeSync</h2>
    </section>
  );
}
