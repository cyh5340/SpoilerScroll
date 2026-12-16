import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findMatches,stripSiteName} from '../dist/match.mjs';
import {modelFor,semanticHit,REPORT_FLOOR,MODELS,STRONG} from '../dist/semantic.mjs';

const now=Date.now();
const entry=(url,title,hoursAgo=1)=>({url,title,lastVisitTime:now-hoursAgo*3_600_000});
const hit=(s,shared)=>semanticHit(s,shared,'english','balanced');

test('English alone uses the small English model; anything else the multilingual one; none means off',()=>{
 assert.equal(modelFor([]),null);
 assert.equal(modelFor(['en']),'english');
 assert.equal(modelFor(['zh']),'multilingual');
 assert.equal(modelFor(['en','fr']),'multilingual');
});
test('similar meaning needs one shared title word, or a much higher similarity alone',()=>{
 const t=MODELS.english.threshold;
 assert.equal(hit(t,1),true);
 assert.equal(hit(t,0),false);
 assert.equal(hit(t+STRONG,0),true);
 assert.equal(hit(t-0.01,3),false);
 assert.equal(semanticHit(t-0.03,1,'english','loose'),true);
 assert.equal(semanticHit(t+0.03,1,'english','strict'),false);
 // The offscreen page reports everything any setting could use.
 assert.ok(REPORT_FLOOR<=MODELS.english.threshold-0.05 && REPORT_FLOOR<=MODELS.multilingual.threshold-0.05);
});
test('a history page close in meaning matches with no shared words, and the notice gets its similarity',()=>{
 const history=[entry('https://news.test/fed','Federal Reserve hikes rates 0.25%'),entry('https://news.test/cook','Rice cooker tips')];
 const post={url:'https://other.test/a',title:'Fed lifts borrowing costs by a quarter point',text:''};
 assert.equal(findMatches(post,history,{minShared:3}).length,0);
 const found=findMatches(post,history,{minShared:3,similar:{'Federal Reserve hikes rates 0.25%':0.8,'Rice cooker tips':0.3},semanticHit:hit});
 assert.deepEqual(found.map(m=>[m.url,m.similarity]),[['https://news.test/fed',0.8]]);
});
test('a weaker meaning match counts only when a title word is shared too',()=>{
 const history=[entry('https://a.test/1','iPhone 17 review: still great a year later'),entry('https://b.test/2','Phone makers report record sales')];
 const post={url:'https://other.test/a',title:'iPhone 18 launch: everything announced',text:''};
 const found=findMatches(post,history,{minShared:3,similar:{'iPhone 17 review: still great a year later':0.6,'Phone makers report record sales':0.6},semanticHit:hit});
 assert.deepEqual(found.map(m=>m.url),['https://a.test/1']);
});
test('meaning matches obey the same exclusions: same site and the page being viewed',()=>{
 const history=[entry('https://news.test/fed','Federal Reserve hikes rates 0.25%')];
 const post={url:'https://news.test/other',title:'Fed lifts borrowing costs by a quarter point',text:''};
 const similar={'Federal Reserve hikes rates 0.25%':0.9};
 assert.equal(findMatches(post,history,{minShared:3,similar,semanticHit:hit,excludeSite:'https://www.news.test/'}).length,0);
 assert.equal(findMatches(post,history,{minShared:3,similar,semanticHit:hit,excludeTitle:'Federal Reserve hikes rates 0.25%'}).length,0);
});
test('word and meaning matches rank together: the stronger signal first',()=>{
 const history=[entry('https://a.test/words','AI routine programming tasks'),entry('https://b.test/meaning','Software jobs change as machines write code')];
 const post={url:'https://other.test/a',title:'AI is automating routine programming tasks',text:''};
 const found=findMatches(post,history,{minShared:3,similar:{'Software jobs change as machines write code':0.9,'AI routine programming tasks':0.7},semanticHit:hit});
 assert.deepEqual(found.map(m=>m.url),['https://b.test/meaning','https://a.test/words']);
});
test('site and section names are removed from history titles before comparing meaning',()=>{
 assert.equal(stripSiteName('Every Academy Award winner this year - YouTube'),'Every Academy Award winner this year');
 assert.equal(stripSiteName('Fed raises rates | CNN Business'),'Fed raises rates');
 assert.equal(stripSiteName('AI tools are automating routine programming tasks : technology'),'AI tools are automating routine programming tasks');
 assert.equal(stripSiteName('Story title - Section - The Site'),'Story title');
 // A colon inside the headline is not a separator, and a long tail is part of the story.
 assert.equal(stripSiteName('Oscars 2026: full list of winners'),'Oscars 2026: full list of winners');
 assert.equal(stripSiteName('Lakers win - and the Celtics lose their fifth straight game at home'),'Lakers win - and the Celtics lose their fifth straight game at home');
 assert.equal(stripSiteName('Short - YouTube Music Premium'),'Short - YouTube Music Premium');
});
