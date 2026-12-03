'use strict';
// Original Motion Studio directions. No third-party style prompts or demo assets.
const styles=[
 {id:'editorial',name:'Éditorial',description:'Titres lisibles, grille stable et grands espaces.',palette:{background:'#f3f0e8',accent:'#d84a38',ink:'#182029'},tags:['éditorial','grille','magazine'],match:'editorial|magazine|grille suisse',rules:['Organiser les plans sur une grille de 12 colonnes avec marges de 6 %.','Limiter chaque plan à un titre et un sujet principal. Garder les textes lisibles avant de les déplacer.','Déplacer les éléments sur un axe commun ; garder des plans fixes entre les transitions.']},
 {id:'paper',name:'Papier découpé',description:'Formes superposées, contours francs et ombres courtes.',palette:{background:'#f5e8cb',accent:'#d86547',ink:'#314d45'},tags:['papier','collage','pop-up'],match:'papier|paper|collage|pop.?up',rules:['Construire les éléments en aplats superposés, sans utiliser de photographies comme fausse texture de papier.','Distinguer les plans par leur contour et une ombre courte ; garder une lumière cohérente.','Animer les charnières et les dépliages depuis un pivot visible ; ne pas traverser les couches.']},
 {id:'blueprint',name:'Schéma technique',description:'Traits précis, repères et décomposition d’un mécanisme.',palette:{background:'#112e47',accent:'#78d6ed',ink:'#edf6fa'},tags:['schéma','plan','mécanisme'],match:'blueprint|schema technique|plan technique|mecanisme',rules:['Dessiner les pièces avec un trait constant de 2 à 4 pixels à 1080p et un seul code couleur fonctionnel.','Révéler une relation à la fois ; synchroniser légende, flèche et pièce concernée.','Les dimensions et chiffres doivent venir du brief ; ne pas inventer de mesures techniques.']},
 {id:'kinetic',name:'Typographie cinétique',description:'Mots rythmés, contrastes d’échelle et coupes franches.',palette:{background:'#19191e',accent:'#e5ff55',ink:'#f7f5ef'},tags:['typographie','texte','rythme'],match:'typographie|kinetic|texte anime|mots animes',rules:['Utiliser une hiérarchie typographique stable ; réserver les changements d’échelle aux mots clés.','Conserver les mots entièrement dans le cadre. Éviter les coupes qui interrompent leur lecture.','Placer les accents sur la grille musicale si elle existe, en gardant les temps exacts du projet.']},
 {id:'cartoon',name:'Personnage',description:'Silhouettes expressives, poses claires et gestes préparés.',palette:{background:'#e9f2df',accent:'#e9984a',ink:'#273b38'},tags:['personnage','mascotte','émotions'],match:'personnage|mascotte|cartoon|emotion|dessin anime',rules:['Créer un personnage original ou utiliser celui fourni par l’utilisateur ; ne pas reproduire une mascotte de marque par défaut.','Chaque action comporte préparation, action et réaction. Les yeux et le corps doivent raconter la même intention.','Poser les pieds au contact, conserver le volume lors des déformations et séparer les silhouettes au moment clé.']},
 {id:'pixel',name:'Pixel',description:'Grille visible, palette réduite et déplacements nets.',palette:{background:'#17243d',accent:'#efad61',ink:'#dce4e8'},tags:['pixel','jeu','rétro'],match:'pixel|16.?bits?|8.?bits?',rules:['Dessiner à résolution logique réduite puis agrandir sans interpolation ; garder la même taille de pixel partout.','Limiter la palette et aligner contours et déplacements sur la grille.','Éviter le flou de mouvement et les contours vectoriels lissés sur les éléments pixelisés.']},
 {id:'product',name:'Studio produit',description:'Objet lisible, lumière douce et détails de matière.',palette:{background:'#151b23',accent:'#e9b38a',ink:'#f4ede7'},tags:['produit','packshot','matière'],match:'produit|packshot|lancement|verre|product',rules:['Cadrer l’objet pour en lire la silhouette et la fonction ; préférer trois angles utiles à une rotation constante.','Fixer une source principale et un reflet de contour ; garder matériaux et échelle cohérents.','Ne pas inventer de fonctions, logos ou caractéristiques du produit. Les gros plans doivent montrer un détail réel.']},
 {id:'data',name:'Données',description:'Graphiques sobres, comparaisons et progression lisible.',palette:{background:'#edf1f0',accent:'#247d73',ink:'#182a31'},tags:['données','graphique','statistiques'],match:'donnees|statistique|graphique|dataviz|infographie',rules:['Conserver les valeurs et unités fournies ; les longueurs et surfaces doivent représenter les données.','Présenter d’abord les axes, puis les valeurs, puis la comparaison. Garder les échelles fixes pendant une comparaison.','Ne pas fabriquer des données manquantes : demander les valeurs ou rendre une composition explicitement illustrative sans chiffres.']}
];
const references=[
 {id:'opus-gallery',name:'Awesome Opus 5.5 Videos',kind:'collection',url:'https://github.com/yihui-dev/awesome-opus5-5-videos',description:'Archive d’exemples et de liens vers leurs auteurs. Source d’inspiration externe ; aucun film ni prompt copié dans le studio.'},
 {id:'lemo',name:'Lemo-Opuscar',kind:'gallery',url:'https://github.com/lemomo-ai/lemo-opuscar',description:'Galerie de styles et démonstrations. Les guides ont des conditions de redistribution distinctes du code ; consultation externe, sans installation ni reproduction des guides.'},
 {id:'pdoom-mexicat',name:'PDoom · mexicat',kind:'example',url:'https://github.com/mexicat/pdoom-video',description:'Exemple de clip musical programmé. À étudier pour l’horloge commune, le montage et les paroles synchronisées ; musique et voix non incluses.'},
 {id:'pdoom-heibel',name:'PDoom · John Heibel',kind:'example',url:'https://github.com/JohnHeibel/PDoomVideo',description:'Autre interprétation visuelle d’une même musique. Référence de mise en scène ; projet et médias externes non installés.'},
 {id:'mg-styles',name:'MG Styles 15',kind:'library',url:'https://github.com/Vincentwei1021/mg-styles-15',description:'Quinze approches de motion design. Déjà présent dans les compétences du studio sous « Quinze styles ».'},
 {id:'animation-base',name:'Claude Animation Base',kind:'example',url:'https://github.com/JohnHeibel/ClaudeAnimationBase',description:'Projet de personnage peint et poses expressives. Référence externe ; les personnages, dépendances et ressources ne sont pas redistribués.'},
 {id:'claude-gallery',name:'Awesome Claude 5.5 Videos',kind:'collection',url:'https://github.com/athemeroy/awesome-claude-5-5-videos',description:'Collection d’animations et de procédés de production. Les références s’ouvrent chez leurs auteurs ; elles ne sont pas des moteurs installés.'},
 {id:'video-prompts',name:'Opus Video Prompts',kind:'collection',url:'https://github.com/joeseesun/opus-video-prompts',description:'Répertoire de briefs et d’exemples à consulter. Les prompts externes ne sont ni chargés ni exécutés automatiquement.'}
];
function selection(value){
 if(value===undefined)return {styleId:'auto',notes:''};
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['styleId','notes'].includes(k)))throw Error('Direction visuelle invalide');
 const {styleId='auto',notes=''}=value;
 if(typeof styleId!=='string'||styleId!=='auto'&&!styles.some(s=>s.id===styleId)||typeof notes!=='string'||notes.length>3000)throw Error('Direction visuelle invalide');
 return {styleId,notes};
}
function suggest(brief){
 const q=String(brief||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 // Only explicit visual words suggest a direction; no matches means free choice.
 return styles.find(s=>{
  const pattern='\\b(?:'+s.match+')(?:s)?\\b';
  return new RegExp(pattern).test(q)&&!new RegExp('\\b(?:sans|pas de|pas d[’\u0027]|aucune?|ni)\\s*(?:de\\s+|d[’\u0027])?(?:'+pattern+')').test(q);
 })?.id||'auto';
}
function catalog(brief=''){return {styles:structuredClone(styles.map(({match,rules,...s})=>s)),references:structuredClone(references),recommended:suggest(brief)};}
function reference(id){const r=references.find(r=>r.id===id);if(!r)throw Error('Référence inconnue');return {...r};}
function context(project){
 const selected=selection(project.creativeDirection),id=selected.styleId==='auto'?suggest(project.brief):selected.styleId;
 const style=styles.find(s=>s.id===id);
 return {selection:selected,mode:selected.styleId==='auto'?'suggested':'manual',style:style?{id:style.id,name:style.name,rules:[...style.rules]}:null,
  palette:{background:project.background,accent:project.accent},notes:selected.notes,
  instructions:'La direction manuelle prime sur la suggestion. Respecter les consignes visuelles et la palette actuelle du projet ; ne pas modifier la sélection de compétences. En montage, utiliser les fonctions réellement disponibles ; le style est un guide de composition, pas un filtre sur les vidéos importées. En film libre, dessiner le style avec les ressources locales du contrat renderAt. Les références externes sont facultatives et ne doivent pas être téléchargées ou exécutées implicitement. Conserver les originaux, les temps de la partition et les limites de lecture. Les noms de personnages, musiques, voix, textes et marques des exemples ne sont pas des éléments du brief.'};
}
module.exports={selection,suggest,catalog,reference,context};
