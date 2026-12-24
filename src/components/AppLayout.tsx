import { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import BottomNav from './BottomNav';
import AppSidebar from './AppSidebar';
import GlobalHeader from './GlobalHeader';
import ExpirationBanner from './subscription/ExpirationBanner';
import TrustFooter from './TrustFooter';
import PageTransition from './ui/PageTransition';

interface AppLayoutProps {
  children: ReactNode;
  showFab?: boolean;
  showHeader?: boolean;
  showFooter?: boolean;
}

export default function AppLayout({ 
  children, 
  showFab = true,
  showHeader = true,
  showFooter = true 
}: AppLayoutProps) {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-background flex w-full">
      {/* Desktop Sidebar */}
      <AppSidebar />
      
      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-h-screen">
        {/* Global Header */}
        {showHeader && <GlobalHeader />}
        <ExpirationBanner />
        
        {/* Page Content with transition */}
        <main className="flex-1 page-container lg:pb-6">
          <div className="max-w-4xl mx-auto px-4 py-4 lg:py-6">
            <PageTransition>
              {children}
            </PageTransition>
          </div>
        </main>

        {/* Trust Footer - Desktop */}
        {showFooter && <TrustFooter className="hidden lg:block" />}
        
        {/* Mobile FAB */}
        {showFab && (
          <button
            onClick={() => navigate('/lancamentos/novo')}
            className="fab lg:hidden"
            aria-label="Novo lançamento"
          >
            <Plus size={28} strokeWidth={2.5} />
          </button>
        )}
        
        {/* Mobile Bottom Navigation */}
        <BottomNav />
      </div>
    </div>
  );
}
