import { strings } from '../../strings';

export function Title({ compact = false }: { compact?: boolean }) {
    return (
        <header className={`w-full text-center ${compact ? 'mb-4 sm:mb-5' : 'mb-5 sm:mb-6'}`}>
            <p className={`font-semibold tracking-wide text-green-400 ${compact ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'}`}>
                {strings.title.overline}
            </p>
            <h1 className={`mx-auto w-fit font-bold tracking-tight text-white ${compact ? 'mt-1 text-4xl sm:text-5xl lg:text-6xl' : 'mt-2 text-5xl sm:mt-3 sm:text-7xl lg:text-8xl'}`}>
                {strings.title.wordmark}
                <span aria-hidden="true" className={`block bg-green-400 ${compact ? 'mt-1.5 h-0.5 w-8 sm:w-12' : 'mt-2 h-1 w-12 sm:mt-3 sm:w-20'}`} />
            </h1>
        </header>
    );
}