# TimeTrack — controle de ponto com rosto, localização e horas extras

Interface em **React** (tema escuro e claro, em verde), servidor em **Python** (sem instalar nada) e banco **SQLite**.

## Como rodar (VSCode)
1. Abra a pasta no VSCode, abra o terminal e rode: `python servidor.py`
2. Abra **http://localhost:8080** no **Chrome ou Edge** (abre sozinho; se a porta estiver ocupada, o terminal mostra a próxima livre).
3. Na **primeira vez** (banco novo) o terminal mostra uma caixa **“CONTA DE ADMINISTRADOR CRIADA”** com o e-mail e uma **senha gerada na hora, que só aparece uma vez**: anote e entre com ela (o sistema pede para trocar a senha no primeiro acesso). Não há senha fixa no código. Para escolher a senha inicial, defina `ADMIN_SENHA` (e `ADMIN_EMAIL`) no `configuracao.env`. Se você já tem um `timetrack.db`, continue entrando com a sua senha.

> O Live Server **não funciona** (o login e os dados passam pela API do `servidor.py`, e o Live Server usa a porta 5500).
> **Não precisa instalar Node nem npm.** O React já vem compilado em `app/app.js`.

### Quer manter as contas da versão anterior?
Copie o seu `timetrack.db` antigo para dentro desta pasta **antes** de rodar. O servidor atualiza o banco sozinho (até a versão 8) sem perder contas, rostos nem pontos. Contas antigas ficam com carga de 8 h/dia.

## Verificação de e-mail (código de 6 dígitos)

> **Desligada por padrão (modo de testes):** o cadastro pede só nome, e-mail e senha, sem código. Para ligar de novo (obrigatório antes de lançar), coloque `VERIFICAR_EMAIL_CADASTRO=sim` no `configuracao.env` e configure o envio de e-mail (`SMTP_*`). A recuperação de senha por código continua funcionando.
No **cadastro** (empresa e funcionário), o e-mail só vale depois de confirmado:
1. A pessoa digita o e-mail e toca em **Enviar código**: o servidor manda um código de **6 números** para a caixa de entrada.
2. Ela digita o código na tela (a conferência é automática ao completar os 6 números) e aparece **“E-mail verificado”**.
3. Só então o botão de criar a conta é liberado (e, para funcionário, o rosto é capturado). O servidor **recusa o cadastro** de e-mail não verificado, mesmo que alguém tente burlar a tela.

Regras: o código vale **10 minutos**, dá **5 tentativas** por código, só pode ser **reenviado após 60 s** e há limite de pedidos por e-mail/IP. O código é guardado só como hash no banco e serve **uma vez**. Contas criadas pelo administrador (em *Usuários*) e a conta de administrador padrão não passam por essa verificação.

### Configurar o envio do e-mail (necessário para mandar de verdade)
1. Copie `implantacao/configuracao.env.exemplo` para **`configuracao.env`** (mesma pasta do `servidor.py`) e preencha `SMTP_SERVIDOR`, `SMTP_USUARIO`, `SMTP_SENHA`… (o `config_email.env` antigo, se existir, também continua valendo). O exemplo já vem pronto para **Gmail** (use uma *senha de app* da conta Google, não a senha normal).
2. Reinicie com `python servidor.py`. O arquivo é lido a cada envio e **nunca é entregue ao navegador**; não compartilhe nem publique.

**Sem configurar** o servidor entra em **modo de teste**: nenhum e-mail sai, o código aparece **no terminal** onde o `servidor.py` roda (e a tela avisa isso). Serve para testar no seu computador, mas **não** é verificação de verdade.
Se o envio falhar (senha errada, sem internet), a tela mostra o erro e o terminal explica o motivo.

## Tema escuro e claro
O tema padrão é o **escuro**. O botão de sol/lua (no menu, ou no canto da tela no login) alterna para o **claro**; a escolha fica salva no navegador.

## Carga horária e horas extras
- A **empresa define a carga horária diária** de cada funcionário (em *Equipe*), de **1 h a 8 h por dia**, de 30 em 30 minutos. **O máximo é 8 h/dia** (jornada normal no Brasil, CLT): o sistema recusa valores maiores, no site e no servidor.
- Há uma **carga padrão da empresa** (vale para quem entrar depois) e o botão **Aplicar a todos**. O administrador também edita a carga em *Usuários*.
- **Hora extra = o que o funcionário trabalhou no dia além da carga definida.** Cada dia é calculado separadamente; turno aberto conta ao vivo. Passou de **2 h extras no dia** (limite da CLT), aparece um alerta.
- **Funcionário** vê: anel do dia com a parte de hora extra em âmbar, quanto falta/passou da carga, e **horas extras de hoje, da semana e do mês** (início e *Registros*).
- **Empresa/administrador** veem: horas extras de hoje no painel (total e por funcionário), e nos **Relatórios** horas extras por dia, semana, mês e por dia detalhado. A **planilha CSV** traz carga, trabalhado e hora extra por dia.
- Observação: o cálculo usa a carga atual de cada funcionário, não desconta intervalos nem aplica adicionais (50%/100%). Confira com o seu contador ou acordo coletivo.

## Salário, horas extras e descontos (tempo real)
Tudo em **Salários** (menu da empresa; o administrador escolhe a empresa no topo).

- **Salário base:** a empresa define o de cada funcionário (mínimo **R$ 1.621,00**; para o ano seguinte, mude `SALARIO_MINIMO` no `configuracao.env`). Sem salário definido, aparece “Sem salário” e nenhum valor é calculado.
- **Valor da hora normal** = salário ÷ horas pagas no mês, onde horas do mês = **jornada semanal × 5** (CLT: 40 h/sem → 200 h; 44 h/sem → 220 h). A jornada semanal vem da carga diária × os dias de trabalho da semana.
- **Hora extra** (o que passa da carga do dia; em dia sem expediente, tudo que se trabalha): a empresa escolhe **porcentagem sobre a hora normal** (padrão 50%: a hora extra vale 1,5×) **ou valor fixo por hora** (R$). O sistema avisa se ficar abaixo do mínimo legal de 50%, mas deixa salvar.
- **Desconto** (opcional, **nasce desligado**): a empresa escolhe **porcentagem por hora não trabalhada** (100% = a hora inteira) **ou valor fixo por hora**. Só conta dia de expediente **já encerrado**, a partir do dia em que o desconto foi ligado e do dia em que a pessoa entrou na empresa. Nunca passa do salário base.
- **Compensação:** com o desconto ligado, as **horas extras do mês cobrem as horas faltantes antes de qualquer desconto**: viram horário normal (não são descontadas nem pagas como extra). Só o que sobrar de falta é descontado; só o que sobrar de extra é pago.
- **Dias de trabalho e folgas:** padrão seg–sex; feriados/folgas da empresa não geram falta. Falta de ponto num dia de expediente = falta da carga inteira. Abono individual (atestado, férias): lance um ponto manual em *Pontos*.
- **Em tempo real:** **Salário do mês = base + horas extras − descontos**, atualizado a cada segundo. O funcionário vê em *Início* (cartão “Meu salário”); a empresa vê no *Painel* (por funcionário e a soma) e em *Relatórios* (com a planilha **“Baixar folha do mês”**).
- **Limites:** é uma **previsão**, não a folha de pagamento: sem INSS, IRRF, FGTS, adicional noturno nem DSR sobre extras. Mudar uma regra ou salário recalcula o mês inteiro (não há histórico de regras). Só o funcionário e a empresa dele veem o salário; o administrador vê tudo.

## Interface reativa (tempo real)
Quando alguém bate o ponto ou a equipe é alterada, o servidor avisa as telas abertas (mesma empresa + administradores) e elas **se atualizam sozinhas em menos de 1 segundo**, sem recarregar. Em *Painel* aparece o indicador “Ao vivo”. Se a conexão cair, a tela reconecta e atualiza sozinha.

## Reconhecimento facial
**Prova de vida por movimento (ponto e login):** a pessoa enquadra o rosto, **vira a cabeça para um lado e depois para o outro** (a ordem é sorteada a cada vez; setas na moldura mostram para onde) e volta a olhar de frente. O descritor enviado é a média dos quadros de frente de antes e de depois do giro, e todos precisam ser da **mesma pessoa** (se alguém trocar de lugar no meio, recomeça). Rosto parado (foto), giro só para um lado ou para o lado errado **não passam**.
> Isso dificulta foto e vídeo simples, mas **não é uma prova de vida certificada**: um vídeo bem feito ou uma máscara podem enganar. Para uso de alto risco, avalie um serviço de prova de vida no servidor.

**Quem pode bater o ponto (servidor):**
- O rosto da conta é comparado só com as capturas **de frente** (as 2 do cadastro + as aprendidas), pela **média das 2 mais próximas**. Distância até **0,50** passa; acima disso **não passa**. **Não existe “confirmar com a senha”**: quem sabe a senha de outra pessoa não consegue bater o ponto no lugar dela.
- Se o rosto está bem mais perto do cadastro de **outro colega** da empresa do que do da conta, é recusado.
- No máximo **10 tentativas de rosto por conta a cada 10 minutos**, e a resposta de erro **não mostra a distância** (isso permitiria ir ajustando um rosto falso até passar).
- O sistema só **aprende** (guarda mais uma captura de frente) quando o rosto é muito parecido com o cadastrado (limite − 0,08), e guarda no máximo 7 dessas.
- **“Atualizar meu rosto”** só funciona com o **mesmo rosto** já cadastrado. Se a aparência mudou muito, a empresa apaga o rosto antigo em *Equipe* e a pessoa cadastra de novo.
- Cadastro: o mesmo rosto não cria duas contas.

**Ajuste fino (`configuracao.env`):** `LIMIAR_ROSTO=0.50` (aceita de 0,35 a 0,56). Nos testes com os modelos deste projeto, a mesma pessoa em cenas bem diferentes ficou entre 0,40 e 0,56 e **pessoas diferentes a partir de 0,60**. Se o dono da conta for barrado com frequência na sua câmera, suba aos poucos (0,52 → 0,55); quanto maior, menos recusas e mais risco de aceitar alguém parecido. Esses números vieram de fotos, não de webcams de funcionários: **teste com pessoas reais** antes de lançar.

**Desempenho:** escolhe sozinho o modo mais rápido (placa de vídeo ou processador; force com `?facial=cpu` ou `?facial=webgl`), detecta só na área da moldura, faz realce automático em ambiente escuro e avisa quando o dispositivo está lento.

## Política de Privacidade
O texto fica em `fonte/src/telas/Privacidade.jsx` (aparece em `#/privacidade`, sem login, e há um link na tela de entrada). Depois de editar, rode `npm run build` na pasta `fonte` (o site usa `app/app.js`, **não** o código-fonte) e, se o texto mudou de forma relevante, aumente `VERSAO_POLITICA` no `servidor.py`: todos os usuários (menos o administrador) terão de aceitar de novo. O nome do responsável e o e-mail de contato vêm de `OPERADOR_NOME` e `CONTATO_PRIVACIDADE` no `configuracao.env` (sem eles, aparece `TimeSync` e um aviso entre colchetes).

## Perfis
| Perfil | O que faz |
|---|---|
| **Funcionário** | Bate entrada/saída (localização + rosto com giro da cabeça), vê cronômetro, carga e horas extras, histórico, atualiza o próprio rosto (o mesmo rosto). |
| **Empresa** | Locais, carga horária, suspende/reativa, apaga rosto, lança/corrige pontos, painel ao vivo, relatórios com horas extras em CSV. Só enxerga a própria equipe. |
| **Administrador** | Controle total de contas, pontos, cargas e empresas; “Zona de perigo” para apagar tudo (digitando APAGAR). |

## Limites no servidor (`servidor.py`, no topo)
`CARGA_MAX_MIN` (480 = 8 h), `LIMIAR_PONTO` (0,50; ajustável por `LIMIAR_ROSTO` no `configuracao.env`), `TENTATIVAS_ROSTO` (10 a cada 10 min), `PRECISAO_MAX` (100 m), `VERSAO_POLITICA` (2). `SALARIO_MINIMO` (1621,00). `python servidor.py --zerar` recomeça do zero.

## Estrutura
```
servidor.py        servidor + API + banco (SQLite: timetrack.db) + tempo real (/api/eventos) + envio do código por e-mail
implantacao/       modelo de configuração (configuracao.env.exemplo), guia de publicação, Nginx e backups
index.html         casca da página (a interface é desenhada pelo React)
app/app.js         interface React COMPILADA (é o que o navegador usa)
css/estilo.css     visual (variáveis de cor para os dois temas, no topo)
fonte/src/         CÓDIGO-FONTE React (telas em telas/, lógica em lib/)
bibliotecas/ modelos/ fontes/ imagens/
```
### Testes automáticos
```
python testes/testar_api.py        # servidor (usa bancos temporários; não mexe no seu timetrack.db)
python testes/testar_navegador.py  # telas, cadastro, política, CSP (precisa: pip install playwright && playwright install chromium)
python testes/testar_facial.py     # giro da cabeça, ponto na tela, rosto diferente recusado, botão de ver a senha
```
### Quer mexer na interface?
```
cd fonte
npm install
npm run build     # gera ../app/app.js     (npm run dev recompila ao salvar)
```
