// 앱 진입점: 모듈을 불러오고 (fixture 모드이면 가짜 서버를 켜고) 세션을 확인해 로그인 또는 첫 화면을 그린다
import './core/util.js';
import './data/store.js';
import './core/calc.js';
import './views/res.js';
import './core/state.js';
import './views/render.js';
import './views/drawer.js';
import './views/logs.js';
import './views/shell.js';
import './views/modals.js';
import './core/nav.js';
import './views/xray.js';
import './views/ctxmenu.js';
import './auth/accounts.js';
import './auth/login.js';
import './admin/admin.js';
import './admin/users.js';
import './admin/audit.js';
import './notify/settings.js';
import './notify/inbox.js';
import './notify/email.js';
import './core/events.js';
import {sim} from './data/sim.js';
import {wireApiEvents,liveRender} from './data/live.js';
import {S} from './core/state.js';
import {ACC} from './auth/accounts.js';
import {renderThemeBtn} from './views/modals.js';
import {bootSession} from './auth/login.js';
/* fixture 모드: 서버가 index.html 에 표시를 넣어 주면 디자인의 가상 데이터와 가짜 REST 를 켠다 */
if(document.querySelector('meta[name="k9sweb-fixture"]'))(await import('/api/fixture/design-data.js')).install();

/* 프로토타입의 2초 가짜 갱신. 실제 서버는 WS 증분을 2초 스로틀로 그린다 (data/live.js) */
setInterval(()=>{if(sim.fixture&&S.live&&ACC){sim.tick();liveRender()}},2000);

wireApiEvents();
renderThemeBtn();
await bootSession();
