import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import CrossModulePanel from '@/views/CrossModulePanel.vue'
import ReroutePanel from '@/views/ReroutePanel.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/cross-module', name: 'cross-module', component: CrossModulePanel },
    { path: '/reroute', name: 'reroute', component: ReroutePanel },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router