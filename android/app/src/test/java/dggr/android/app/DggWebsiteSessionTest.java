package dggr.android.app;

import org.junit.Test;

import static org.junit.Assert.*;

public class DggWebsiteSessionTest {
    @Test public void acceptsOnlyHttpsNavigationOnTheWebsiteAndSignInProviders() {
        assertEquals("www.destiny.gg", DggWebsiteSession.loginHost(DggWebsiteSession.LOGIN_URL));
        assertNull(DggWebsiteSession.loginHost("https://accounts.google.com/signin"));
        assertEquals("passport.twitch.tv", DggWebsiteSession.loginHost("https://passport.twitch.tv/authorize"));
        for (String url : new String[] {
                "http://www.destiny.gg/profile", "https://www.destiny.gg:444/profile",
                "https://user@www.destiny.gg/profile", "https://www.destiny.gg@other.example/profile",
                "https://other.example/?url=https://www.destiny.gg/profile",
                "https://www.destiny.gg.other.example/profile", "https://nottwitch.tv/profile",
                "file:///profile", "javascript:void(0)"
        }) {
            assertNull(url, DggWebsiteSession.loginHost(url));
        }
    }

    @Test public void googleSignInAlwaysStartsANewBrowserLogin() {
        assertTrue(DggWebsiteSession.googleLogin(DggWebsiteSession.GOOGLE_HANDOFF));
        assertTrue(DggWebsiteSession.googleLogin("https://accounts.google.com/o/oauth2/auth?state=fixture"));
        assertTrue(DggWebsiteSession.googleLogin("https://ACCOUNTS.GOOGLE.COM./signin"));
        assertFalse(DggWebsiteSession.googleLogin("https://accounts.google.com.invalid/signin"));
        assertFalse(DggWebsiteSession.googleLogin("https://accounts.google.com@other.example/"));
        assertFalse(DggWebsiteSession.googleLogin("https://discord.com/?url=accounts.google.com"));
        assertFalse(DggWebsiteSession.googleLogin("dggr-login://google/other"));
    }

    @Test public void onlyTheDestinyProfilePageCanEndTheWebsiteFlow() {
        assertTrue(DggWebsiteSession.isDestinyPage("https://www.destiny.gg/profile?example=1", "/profile"));
        assertTrue(DggWebsiteSession.isDestinyPage("https://destiny.gg/profile/", "/profile"));
        assertFalse(DggWebsiteSession.isDestinyPage("https://discord.com/profile", "/profile"));
        assertFalse(DggWebsiteSession.isDestinyPage("https://www.destiny.gg/profile-archive", "/profile"));
        assertFalse(DggWebsiteSession.isDestinyPage("https://www.destiny.gg/login?follow=/profile", "/profile"));
    }

    @Test public void checksOnlyTheTwoWebsiteCredentialsAndPreservesEqualsInTheirValues() {
        DggWebsiteSession session = DggWebsiteSession.fromCookies(
                "unrelated=fake; authtoken=fake; sid=fake-session; rememberme=fake-remember==");
        assertNotNull(session);
        assertEquals("https://www.destiny.gg/api/chat/me", session.verificationRequest().url().toString());
        assertEquals("sid=fake-session; rememberme=fake-remember==", session.verificationRequest().header("Cookie"));
        DggWebsiteSession remembered = DggWebsiteSession.fromCookies("rememberme=fake-remember");
        assertNotNull(remembered);
        assertEquals("rememberme=fake-remember", remembered.verificationRequest().header("Cookie"));
        assertNull(DggWebsiteSession.fromCookies("sid=fake\r\nheader; rememberme=; authtoken=fake"));
        assertNull(DggWebsiteSession.fromCookies(null));
    }
}
