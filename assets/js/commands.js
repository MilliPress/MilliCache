/* global millicache */

import apiFetch from '@wordpress/api-fetch';
import { store as commandsStore } from '@wordpress/commands';
import { dispatch, select, subscribe } from '@wordpress/data';
import { addAction, doAction } from '@wordpress/hooks';
import { __, _n, sprintf } from '@wordpress/i18n';

import { showAdminbarFeedback } from './shared/adminbar-feedback';
import {
	clearIcon,
	expireIcon,
	preloadIcon,
	searchIcon,
	settingsIcon,
} from './shared/icons';

// Registered without context so a regular Cmd+K open stays uncluttered;
// the admin bar button promotes the commands to the pre-loaded 'root'
// context for its palette session.

let demoteSubscription = null;

// The closing palette restores focus to the admin bar button, leaving a
// focus ring on the swapped result label; drop that focus once it lands.
function releaseAdminbarFocus() {
	const button = document.querySelector(
		'#wp-admin-bar-millicache > button.ab-item'
	);
	if ( ! button ) {
		return;
	}

	if ( button.ownerDocument.activeElement === button ) {
		button.blur();
		return;
	}

	const onFocus = () => button.blur();
	button.addEventListener( 'focus', onFocus, { once: true } );
	// A Cmd+K-opened palette never returns focus here; stop waiting.
	setTimeout( () => button.removeEventListener( 'focus', onFocus ), 1000 );
}

function clearCache( data ) {
	releaseAdminbarFocus();

	// The network endpoint takes raw flag patterns (no per-site prefix).
	const path = millicache.is_network_admin
		? '/millicache/v1/network/cache'
		: '/millicache/v1/cache';

	apiFetch( { path, method: 'POST', data } )
		.then( ( result ) =>
			showAdminbarFeedback(
				result.message,
				result.success ? 'success' : 'error'
			)
		)
		.catch( ( error ) =>
			showAdminbarFeedback(
				error.message || 'Error clearing cache',
				'error'
			)
		);
}

// Mirrors Manager::targets(); the network endpoint treats every target as
// a raw flag pattern instead.
function classifyTarget( target ) {
	if ( millicache.is_network_admin ) {
		return 'flag';
	}
	if ( /^https?:\/\//i.test( target ) || target.startsWith( '/' ) ) {
		return 'url';
	}
	if ( /^\d+$/.test( target ) ) {
		return 'post';
	}
	return 'flag';
}

// A flag can be any string, so a bare word outside our own session would rank
// MilliCache above the real results in every admin search.
const TARGET_SHAPE = /^https?:\/\/|^\/|^\d+$|[:*]/i;

// How a bare flag opts in; stripped before the target is sent.
const FLAG_MARKER = /^flag:/i;

// Bare paths clear on the current site; show them resolved like the server does.
function displayTarget( target ) {
	return 'url' === classifyTarget( target ) && target.startsWith( '/' )
		? millicache.home_url + target
		: target;
}

// The `_n()` calls stay literal (no lookup tables) so make-pot extraction works.
function targetsLabel( targets, expire ) {
	const types = new Set( targets.map( classifyTarget ) );
	const type = 1 === types.size ? types.values().next().value : 'mixed';
	const list = targets.map( displayTarget ).join( ', ' );
	const count = targets.length;

	if ( expire ) {
		switch ( type ) {
			case 'post':
				return sprintf(
					/* translators: %s: post IDs typed into the command palette. */
					_n(
						'MilliCache: Expire cache for post %s',
						'MilliCache: Expire cache for posts %s',
						count,
						'millicache'
					),
					list
				);
			case 'url':
				return sprintf(
					/* translators: %s: URLs typed into the command palette. */
					_n(
						'MilliCache: Expire cache for URL %s',
						'MilliCache: Expire cache for URLs %s',
						count,
						'millicache'
					),
					list
				);
			case 'flag':
				return sprintf(
					/* translators: %s: cache flags typed into the command palette. */
					_n(
						'MilliCache: Expire cache for flag %s',
						'MilliCache: Expire cache for flags %s',
						count,
						'millicache'
					),
					list
				);
			default:
				return sprintf(
					/* translators: %s: cache flags, post IDs or URLs typed into the command palette. */
					__( 'MilliCache: Expire cache for %s', 'millicache' ),
					list
				);
		}
	}

	switch ( type ) {
		case 'post':
			return sprintf(
				/* translators: %s: post IDs typed into the command palette. */
				_n(
					'MilliCache: Clear cache for post %s',
					'MilliCache: Clear cache for posts %s',
					count,
					'millicache'
				),
				list
			);
		case 'url':
			return sprintf(
				/* translators: %s: URLs typed into the command palette. */
				_n(
					'MilliCache: Clear cache for URL %s',
					'MilliCache: Clear cache for URLs %s',
					count,
					'millicache'
				),
				list
			);
		case 'flag':
			return sprintf(
				/* translators: %s: cache flags typed into the command palette. */
				_n(
					'MilliCache: Clear cache for flag %s',
					'MilliCache: Clear cache for flags %s',
					count,
					'millicache'
				),
				list
			);
		default:
			return sprintf(
				/* translators: %s: cache flags, post IDs or URLs typed into the command palette. */
				__( 'MilliCache: Clear cache for %s', 'millicache' ),
				list
			);
	}
}

// Same-name registration overwrites in the store; doubles as the context switch.
function registerCommands( context ) {
	dispatch( commandsStore ).registerCommand( {
		name: 'millicache/clear',
		label: millicache.is_network_admin
			? __( 'MilliCache: Clear network cache', 'millicache' )
			: __( 'MilliCache: Clear website cache', 'millicache' ),
		icon: clearIcon,
		context,
		category: 'action',
		callback: ( { close } ) => {
			close();
			clearCache( {
				action: 'clear',
				is_network_admin: millicache.is_network_admin,
			} );
		},
	} );

	dispatch( commandsStore ).registerCommand( {
		name: 'millicache/expire',
		label: millicache.is_network_admin
			? __( 'MilliCache: Expire network cache', 'millicache' )
			: __( 'MilliCache: Expire website cache', 'millicache' ),
		icon: expireIcon,
		context,
		category: 'action',
		callback: ( { close } ) => {
			close();
			clearCache( {
				action: 'clear',
				expire: true,
				is_network_admin: millicache.is_network_admin,
			} );
		},
	} );

	dispatch( commandsStore ).registerCommandLoader( {
		name: 'millicache/clear-targets',
		context,
		hook: ( { search } ) => {
			const typed = ( search || '' )
				.split( ',' )
				.map( ( target ) => target.trim() )
				.filter( Boolean );

			// One ambiguous token drops the whole offer.
			const offer =
				typed.length &&
				( context || typed.every( ( t ) => TARGET_SHAPE.test( t ) ) );

			// A lone `flag:` strips to empty, which is a full clear.
			const targets = offer
				? typed
						.map( ( target ) => target.replace( FLAG_MARKER, '' ) )
						.filter( Boolean )
				: [];

			if ( ! targets.length ) {
				return { commands: [], isLoading: false };
			}

			// cmdk filters on searchLabel and uses it as the item identity:
			// keep the raw search in it, and keep the two distinct.
			const clearSearchLabel = sprintf(
				/* translators: %s: cache flags, post IDs or URLs typed into the command palette. */
				__( 'MilliCache: Clear cache for %s', 'millicache' ),
				search
			);
			const expireSearchLabel = sprintf(
				/* translators: %s: cache flags, post IDs or URLs typed into the command palette. */
				__( 'MilliCache: Expire cache for %s', 'millicache' ),
				search
			);

			return {
				commands: [
					{
						name: 'millicache/clear-targets',
						label: targetsLabel( targets, false ),
						searchLabel: clearSearchLabel,
						icon: clearIcon,
						category: 'action',
						callback: ( { close } ) => {
							close();
							clearCache( {
								action: 'clear_targets',
								targets,
							} );
						},
					},
					{
						name: 'millicache/expire-targets',
						label: targetsLabel( targets, true ),
						searchLabel: expireSearchLabel,
						icon: expireIcon,
						category: 'action',
						callback: ( { close } ) => {
							close();
							clearCache( {
								action: 'clear_targets',
								expire: true,
								targets,
							} );
						},
					},
				],
				isLoading: false,
			};
		},
	} );

	// Add-ons re-register on this.
	doAction( 'millicache.commands.context', context );
}

millicache.commands = {
	showFeedback: showAdminbarFeedback,
	releaseFocus: releaseAdminbarFocus,
	// Add-ons pick their command icons from the same family.
	icons: {
		clear: clearIcon,
		expire: expireIcon,
		preload: preloadIcon,
		search: searchIcon,
		settings: settingsIcon,
	},
};

registerCommands( undefined );

addAction( 'millicache.adminbar.paletteOpen', 'millicache/commands', () => {
	registerCommands( 'root' );

	if ( demoteSubscription ) {
		return;
	}

	// Subscribers also fire on our own pre-open dispatches; latch on open.
	let wasOpen = false;
	demoteSubscription = subscribe( () => {
		const isOpen = select( commandsStore ).isOpen();

		if ( isOpen ) {
			wasOpen = true;
			return;
		}

		if ( wasOpen ) {
			demoteSubscription();
			demoteSubscription = null;
			registerCommands( undefined );
		}
	}, commandsStore );
} );
