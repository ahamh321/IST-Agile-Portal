using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class SessionTests(PortalApiFactory api)
{
    [Fact]
    public async Task SignIn_sets_an_HttpOnly_SameSite_cookie_and_returns_the_user_without_secrets()
    {
        var browser = api.Browser();
        var response = await browser.PostAsJsonAsync("/api/session", new { email = "  Admin@IST.example ", password = "123456" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"));
        Assert.StartsWith("ist_session=", cookie);
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains("\"mustChangePassword\":", body);
        Assert.DoesNotContain("pbkdf2", body);
        Assert.DoesNotContain("passwordHash", body, StringComparison.OrdinalIgnoreCase);

        // The database keeps only the token's hash, never the token itself.
        var token = cookie.Split(';')[0]["ist_session=".Length..];
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(token)));
        Assert.Equal(1, await PortalApiFactory.ScalarAsync($"SELECT COUNT(*) FROM UserSessions WHERE TokenHash = 0x{hash}"));
        Assert.Equal(0, await PortalApiFactory.ScalarAsync(
            $"SELECT COUNT(*) FROM UserSessions WHERE CHARINDEX(CONVERT(VARBINARY(100), '{token}'), TokenHash) > 0"));
    }

    [Fact]
    public async Task Wrong_password_and_unknown_email_get_the_same_answer()
    {
        var wrongPassword = await api.Browser().PostAsJsonAsync("/api/session", new { email = "admin@ist.example", password = "nope" });
        var unknownEmail = await api.Browser().PostAsJsonAsync("/api/session", new { email = "nobody@ist.example", password = "nope" });

        Assert.Equal("invalid-credentials", await wrongPassword.ErrorCode(HttpStatusCode.BadRequest));
        Assert.Equal("invalid-credentials", await unknownEmail.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task Five_wrong_passwords_lock_the_email()
    {
        const string email = "locked.out@ist.example";
        for (var i = 0; i < 5; i++)
            await api.Browser().PostAsJsonAsync("/api/session", new { email, password = "guess" + i });

        var next = await api.Browser().PostAsJsonAsync("/api/session", new { email, password = "123456" });

        Assert.Equal("too-many-attempts", await next.ErrorCode(HttpStatusCode.TooManyRequests));
    }

    [Fact]
    public async Task The_data_needs_a_session()
    {
        var response = await api.Browser().GetAsync("/api/data");

        Assert.Equal("sign-in-required", await response.ErrorCode(HttpStatusCode.Unauthorized));
    }

    [Fact]
    public async Task A_made_up_session_cookie_signs_nobody_in()
    {
        var client = api.CreateClient(new() { HandleCookies = false });
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/data");
        request.Headers.Add("Cookie", "ist_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");

        var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Changes_without_the_client_header_are_refused_as_cross_site_requests()
    {
        var browser = await api.SignedInAs("islam.tarek@ist.example");
        browser.DefaultRequestHeaders.Remove("X-IST-Client");

        var response = await browser.PostAsJsonAsync("/api/products", new { name = "Sneaky" });

        Assert.Equal("not-allowed", await response.ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task Signing_out_ends_the_session_on_the_server()
    {
        var browser = await api.SignedInAs("karim.ehab@ist.example");
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync("/api/session")).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await browser.DeleteAsync("/api/session")).StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await browser.GetAsync("/api/session")).StatusCode);
    }

    [Fact]
    public async Task Someone_who_must_choose_a_password_changes_nothing_else_first()
    {
        var manager = await api.SignedInAs("islam.tarek@ist.example");
        var created = await manager.PostAsJsonAsync("/api/users", new { name = "Fresh Start", email = "fresh.start@ist.example", role = "engineer", phone = "+20 100 000 0000" });
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        var reset = await manager.PostAsync($"/api/users/{id}/reset-password", null);
        var temporary = (await reset.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("password").GetString()!;
        var fresh = await api.SignedInAs("fresh.start@ist.example", temporary);

        // Reading is fine; changing anything but the password is refused.
        Assert.Equal(HttpStatusCode.OK, (await fresh.GetAsync("/api/data")).StatusCode);
        var profile = await fresh.PutAsJsonAsync("/api/account/profile", new { name = "Fresh Start", phone = "", bio = "" });
        Assert.Equal("password-change-required", await profile.ErrorCode(HttpStatusCode.Forbidden));

        var changed = await fresh.PutAsJsonAsync("/api/account/password", new { currentPassword = temporary, newPassword = "Fresh-start-1" });
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        var updated = await fresh.PutAsJsonAsync("/api/account/profile", new { name = "Fresh Start", phone = "", bio = "" });
        Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
    }

    [Fact]
    public async Task Changing_the_password_checks_it_and_signs_out_the_other_sessions()
    {
        const string email = "ahmed.nasser@ist.example";
        var here = await api.SignedInAs(email);
        var elsewhere = await api.SignedInAs(email);

        var weak = await here.PutAsJsonAsync("/api/account/password", new { currentPassword = "123456", newPassword = "short" });
        Assert.Equal("password-weak", await weak.ErrorCode(HttpStatusCode.BadRequest));
        var wrong = await here.PutAsJsonAsync("/api/account/password", new { currentPassword = "000000", newPassword = "Better-pass-1" });
        Assert.Equal("password-wrong", await wrong.ErrorCode(HttpStatusCode.BadRequest));

        var changed = await here.PutAsJsonAsync("/api/account/password", new { currentPassword = "123456", newPassword = "Better-pass-1" });

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        var user = await changed.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(user.GetProperty("mustChangePassword").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await here.GetAsync("/api/session")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await elsewhere.GetAsync("/api/session")).StatusCode);
        await api.SignedInAs(email, "Better-pass-1");
    }

    [Fact]
    public async Task A_profile_picture_must_really_be_a_picture()
    {
        var browser = await api.SignedInAs("marawan.ali@ist.example");
        var fakePng = "data:image/png;base64," + Convert.ToBase64String("MZ this is a program"u8.ToArray());
        var realGif = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";

        var refused = await browser.PutAsJsonAsync("/api/account/picture", new { dataUrl = fakePng });
        var accepted = await browser.PutAsJsonAsync("/api/account/picture", new { dataUrl = realGif });

        Assert.Equal("picture-type", await refused.ErrorCode(HttpStatusCode.BadRequest));
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
        var user = await accepted.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(realGif, user.GetProperty("avatar").GetString());
    }
}
