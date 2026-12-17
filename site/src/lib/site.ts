import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const INSTALL_URL = 'https://discord.com/oauth2/authorize?client_id=1539704001535156254';
export const WEB_APP_URL = 'https://bardo-discord.bardo-discord.workers.dev/';

export const container = 'site-container mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-16';
export const primaryCta = cn(buttonVariants({ size: 'lg' }), 'site-cta h-12 rounded-full px-6 text-base font-semibold active:translate-y-px');
export const quietCta = cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'site-cta h-12 rounded-full border-rule-strong bg-transparent px-6 text-base font-semibold hover:border-foreground hover:bg-paper-2 active:translate-y-px');
export const navCta = cn(buttonVariants({ variant: 'outline' }), 'site-install h-11 rounded-full border-rule-strong bg-transparent px-4 font-semibold hover:border-foreground active:translate-y-px');
