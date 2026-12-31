# three-ginga

Personagens que não atravessam uns aos outros, para [three.js](https://threejs.org).

![Dois pares de personagens se cruzando. Sem a three-ginga, um braço sai de dentro do outro corpo. Com ela, os corpos se tocam e param na pele.](docs/before-after.jpg)

Motores de física mantêm o personagem fora das paredes com uma cápsula em volta do corpo inteiro. Mas braços e pernas vêm de animações gravadas, e a animação não sabe quem está ao lado. Por isso a mão entra no peito do outro.

A three-ginga é uma camada fina que roda depois das animações e antes de desenhar:

- **Contato.** Tronco, braços e pernas de personagens diferentes param na superfície um do outro. Cotovelos e joelhos dobram para abrir espaço.
- **Com qualquer número de quadros.** Duas mãos que batem não trocam de lado entre um quadro e o seguinte.
- **De qualquer tamanho.** Alto ao lado de baixo, magro ao lado de forte, com a escala mudada antes ou depois: a distância vem dos ossos e da pele de cada um.
- **Inércia.** Trocar de animação nunca faz um osso dar um tranco. Movimento suave passa sem atraso.
- **Alcance.** Leva a mão ou o pé a um ponto do cenário, como uma bola ou uma maçaneta.
- **Pé que não escorrega.** Andando, correndo ou girando, o pé que está no chão fica onde pousou, e a passada acompanha a velocidade.
- **Peso.** O braço chega um pouco depois do tronco, a mão depois do braço, e a cabeça fica firme.
- **Queda.** Quem caiu solta os braços e as pernas no chão, em vez de congelar com a mão no ar.
- **Roupa que serve.** As pernas ficam dentro da saia, e a joelheira é recortada da pele de quem usa.
- **Milhares de pessoas.** Cada uma na sua animação e no seu tempo, com um desenho por malha.
- **Mãos.** Aperto de mão, toca aqui, ajudar alguém a levantar, carinho no cachorro: a palma vira, encosta na pele e fica.
- **Movimentos de um GIF.** Lê como uma pessoa se mexe num GIF ou vídeo e repete em qualquer personagem.

Só depende do three.js.

## Veja no navegador

- **[Salsa](https://jotanas.github.io/three-ginga/demo/salsa.html):** duas pessoas dançando, com e sem contato, lado a lado
- **[Mãos](https://jotanas.github.io/three-ginga/demo/hands.html):** aperto de mão, dedos entrelaçados, braços cruzados, ajudar a levantar
- **[Entre um quadro e outro](https://jotanas.github.io/three-ginga/demo/frames.html):** o mesmo toca aqui a 60, 30 e 15 quadros por segundo, e alguém que vai de 1,10 m a 2,30 m ao lado de outro
- **[Pés](https://jotanas.github.io/three-ginga/demo/walk.html):** duas pessoas andam numa velocidade para a qual a animação não foi feita; a marca vermelha é onde o pé escorrega
- **[Roupa](https://jotanas.github.io/three-ginga/demo/wear.html):** a mesma saia e as mesmas joelheiras, com e sem: quanto da saia tem uma perna atravessada
- **[Praça](https://jotanas.github.io/three-ginga/demo/square.html):** até 6 mil pessoas em volta de um palco
- **[Multidão](https://jotanas.github.io/three-ginga/demo/):** doze pessoas em faixas apertadas; ligue e desligue o contato

![Aperto de mão, toca aqui, braços cruzados, mãos dadas com os dedos entrelaçados, ajudar a levantar e fazer carinho, cada um com um close das mãos.](docs/hands.jpg)

[Read in English](README.md)

![A mesma salsa duas vezes. À esquerda, sem a three-ginga, a mão em vermelho está dentro do corpo do par. À direita, com ela, a mão fica apoiada nas costas.](docs/salsa.gif)

*Duas pessoas dançando salsa, gravadas juntas e repetidas em dois manequins, em meia velocidade. Em vermelho, o que está dentro do outro corpo. Em 19 segundos, os quadros com um braço mais de 3 cm dentro do tronco ou da cabeça do par caem de 12% para 0,3%. Dança: CMU Graphics Lab Motion Capture Database, mocap.cs.cmu.edu.*

![À esquerda, um GIF de um soldado correndo. À direita, outro personagem fazendo a mesma corrida, lida desse GIF.](docs/gif-to-move.gif)

*À esquerda, o GIF. À direita, outro personagem repetindo o que foi lido, sem ajuste à mão.*

## Como usar

```sh
npm install three-ginga three
```

```js
import { Ginga } from 'three-ginga';

const ginga = new Ginga();
const ana = ginga.add(modeloDaAna.scene); // qualquer humanoide com esqueleto, já na cena
const leo = ginga.add(modeloDoLeo.scene);

function quadro(dt) {
  mixerDaAna.update(dt);
  mixerDoLeo.update(dt);
  ana.reach('rightHand', bola.position, 0.8); // opcional
  ginga.update(dt);                           // por último, antes de desenhar
  renderer.render(scene, camera);
}
```

Os ossos são achados pelo nome em esqueletos do Mixamo, Ready Player Me, Unreal, VRM e Rigify. Com nomes desconhecidos, são achados pelo formato do esqueleto, se o personagem estiver em pé. Se ainda faltar algum, a mensagem de erro diz qual e você aponta: `ginga.add(modelo, { bones: { leftLowerArm: 'Osso_017' } })`.

Todas as opções, as medições e os limites estão no [README em inglês](README.md).

## Entre um quadro e outro

![O mesmo toca aqui duas vezes, quatro quadros de cada. Em cima, as mãos trocam de lado entre o primeiro quadro e o segundo. Embaixo, as palmas se encontram.](docs/frames.jpg)

*Um toca aqui a 15 quadros por segundo. Em cima, `swept: false`. Embaixo, `swept: true`, que já vem ligado.*

A 15 quadros por segundo, uma mão rápida anda uns 25 cm de um quadro para o outro. As palmas podem trocar de lado sem que nenhum quadro mostre uma dentro da outra. Por isso o contato acompanha o caminho desde a última pose mostrada: o que ia atravessar para onde encostou, do lado de onde veio.

Na mesma batida, começando em momentos diferentes do quadro, a 15 por segundo: na versão 0.13 as palmas trocavam de lado em 15 de 24 vezes, e só em 3 aparecia um quadro com elas juntas. Agora trocam em nenhuma e aparecem juntas nas 24. A 60 por segundo também trocavam, nas 24.

## Alto, baixo e largo

A posição de cada parte vem dos ossos do personagem, e a grossura, da pele dele, medida no `add()`. A escala pode estar no modelo, num grupo acima ou no esqueleto, e pode mudar depois do `add()`. Só tem que ser igual nos três eixos.

Se algo ainda parecer errado, [abra um aviso](https://github.com/jotanas/three-ginga/issues/new/choose) com o que `console.log(ginga.report())` mostra, o modelo e a animação.

## Movimentos de um GIF

```sh
pip install pillow "mediapipe==0.10.21"   # Python 3.9 a 3.12
python skills/three-ginga/scripts/gif_to_move.py chute.gif
```

Sai um `chute.move.json`, que você toca com `body.play(movimento)`, e uma folha com todos os quadros, o tempo de cada um e o esqueleto encontrado. O movimento é uma lista de direções no tempo, então serve para qualquer esqueleto e dá para corrigir à mão.

**É um rascunho, não captura de movimento.** Em GIFs com resposta conhecida, braços e pernas ficaram em média 20° fora. Em filmagem real só foi conferido a olho, num vídeo de celular de 6 segundos com uma pessoa dançando: achou a pessoa nos 181 quadros, até com as pernas cruzadas. Saltos ainda não foram conferidos em filmagem real. Mãos, cabeça e pés não são lidos. Use referências que você tem direito de usar.

## Pé, peso e queda

![Dois manequins andando. Atrás de um há riscos vermelhos, onde o pé escorregou. Atrás do outro, pontos azuis.](docs/feet.jpg)

```js
const ginga = new Ginga({ ground: 0, feet: true, weight: 1 });

const queda = ana.rest();   // caiu: braço e perna descem com o próprio peso
queda.release();            // vai se levantar
```

O jogo quase nunca anda na velocidade para a qual a animação foi feita. Com `feet`, o pé que pousa fica no lugar, a passada abre ou fecha até combinar com a velocidade, e quem gira parado dá passinhos. Correndo, o escorregão caiu de 31 para 0 centímetros por segundo no Xbot e de 30 para 0 no Soldier. Para medir no seu personagem: `body.footSlide()` a cada quadro.

## Roupa, joelheira e munhequeira

![O mesmo manequim correndo e levantando o joelho, sem e com a biblioteca. Sem ela, a coxa sai pela saia cinza e as joelheiras são tubos soltos. Com ela, a saia amarela fica por cima da coxa e as joelheiras servem.](docs/wear.jpg)

```js
import { drape, wrap } from 'three-ginga/wear';

wrap(modelo, 'leftKnee', { pad: 0.012 });   // joelheira: faz uma vez e pronto
const barra = drape(modelo, saia);          // a saia que o personagem já veste

barra.update(dt);                           // a cada quadro, depois do ginga.update()
```

`wrap()` faz joelheira, cotoveleira, munhequeira ou meião em cotovelo, pulso, joelho ou tornozelo. Procura a pele em volta, passa reto por cima dos buracos e usa os mesmos ossos, então serve em qualquer personagem. Quando o joelho dobra, a peça continua redonda.

`drape()` cuida da parte solta de uma saia, um casaco, um short largo ou a barra da camisa: o pano acompanha as coxas, nenhum ponto fica dentro da perna, e a barra atrasa um pouco quando a pessoa sai andando. Em pé, a roupa fica como foi modelada.

Medido por fora no Xbot: da pele das coxas que a saia cobre, a parte que fica para fora caiu de 5,9% para 0,2% correndo e de 4,8% para zero andando. Não é simulação de tecido: não faz dobra nem vento. Funciona com `WebGLRenderer`.

## Milhares de pessoas

![Uma praça com 2.500 pessoas de várias cores em volta de um palco redondo, com um balão vermelho por cima.](docs/crowd.jpg)

```js
import { Crowd, bakeCrowd } from 'three-ginga/crowd';

const pronto = bakeCrowd(gltf.scene, gltf.animations);   // uma vez, ao carregar
const povo = new Crowd(pronto, 2000, { castShadow: true });
scene.add(povo);
povo.set(0, { position, turn, color: '#d8362a', clip: 'idle', time: 1.3 });
povo.play(0, 'cheer', 0.4);        // passa de uma animação para a outra
povo.watch(0, balao.position);     // vira a cabeça
povo.update(dt);                   // a cada quadro
```

As poses são calculadas uma vez e guardadas numa textura; depois quem faz a conta é a placa de vídeo. Duas mil pessoas custam 0,04 ms de JavaScript por quadro. Use um personagem leve, de mil ou dois mil triângulos. É para quem está ao fundo: entre elas não há contato nem pé travado. Funciona com `WebGLRenderer`.

## Mão com mão

```js
const aperto = ginga.shake(ana, leo);                                       // aperto de mão completo
const cruzados = ginga.crossArms(ana);                                      // braços cruzados, sem animar nada
const juntas = ginga.hold(ana, 'rightHand', leo, 'rightHand', { grip: 0.6 }); // palma com palma
ginga.hold(ana, 'leftHand', leo, 'rightHand', { lace: true });              // dedos entrelaçados
juntas.release();                                                          // para soltar
ginga.touch(leo, 'rightHand', cabecaDoCachorro, { radius: 0.1 });           // carinho
```

A palma também pousa em outras coisas, e o pé fica plantado:

```js
ginga.touch(ana, 'rightHand', 'leftUpperArm', { along: 0.7, grip: 0.7 }); // segurando o outro braço
ginga.touch(ana, 'leftHand', 'body', { clothes: camisa });               // mão na cintura, por cima da camisa
ginga.touch(leo, 'leftHand', 'ground');                                  // palma deitada no chão
ginga.plant(leo, 'rightFoot', { at, normal, toes });                     // sola no poste, sem escorregar
```

Com `ground` ligado, nenhuma mão passa para baixo do chão.

No `hold`, as palmas viram uma para a outra, se encontram onde os dois braços alcançam, e cada dedo fecha até encostar. Se os braços não alcançam, solta sozinho e volta quando der. Na salsa da demonstração, com `near: 0.12`, as mãos dadas ficam encostadas em todos os quadros medidos, e um dedo entra mais de 6 mm na outra mão em 11% deles. Veja a [demonstração das mãos](https://jotanas.github.io/three-ginga/demo/hands.html).

## O braço contra o próprio corpo

Ligado por padrão (`self: true`). O contorno do corpo é medido na pele do próprio personagem, o braço leva dez partículas, e a que entra é levada até a superfície. Uma mão animada atravessando a barriga dá a volta. Encostar pode: braços cruzados e mão na cintura continuam iguais. Para medir: `body.selfOverlap()`.

## O pé e a bola

`ginga.addBall(bola, raio)` mantém pé e canela fora da bola. A perna cede e a bola não muda de lugar.

## React Three Fiber

```jsx
import { useGinga } from 'three-ginga/react';
const ginga = new Ginga({ ground: 0 });   // um só, fora dos componentes
const body = useGinga(ginga, group);      // no personagem, depois do useAnimations
```

Não chame `ginga.update()` por conta própria: se um personagem carrega depois, a animação dele passa por cima da correção.

## Braço rápido sem defeito

Soco e espadada da própria animação passam sem perder força. O que é segurado é o pulo de uma animação para outra.

Se as poses são feitas por código, use `new Ginga({ strikes: 'asked' })` e diga quais membros estão batendo:

```js
// faltam `time` segundos para o toque; depois dele, o número fica negativo
ana.strike('rightFoot', { at: bola, radius: 0.11, time, direction: mira, part: 'inside' });
```

O pé encosta na bola na hora certa, sem entrar nela, e segue o movimento.

Cada junta do braço tem um teto de giro (`SPEED_LIMITS`). Antes, uma troca brusca de pose girava o braço a mais de 100 rad/s por um quadro.

## O que ela não faz

- **Não planeja caminho.** Se o jogo mandar dois personagens para o mesmo ponto, eles vão se sobrepor. Mantenha os centros a uns 40 cm.
- **Não é motor de física.** Para paredes, objetos e quedas, use o [Rapier](https://rapier.rs). Os dois funcionam bem juntos.
- **Não acompanha**, entre um personagem e outro, roupa solta, cabelo comprido, ponta do pé nem objetos na mão.

## Licença

[MIT](LICENSE)
